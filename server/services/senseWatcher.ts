import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { getAppSettings } from '../db.ts';
import { listProjects } from './projectManager.ts';
import {
  discoverAllApprovedProjects,
  listApprovedDirectories,
  logSenseEvent,
  upsertSenseProfile,
} from './senseDiscovery.ts';
import { enqueueTestJob, pauseQueue, resumeQueue, type TestingMode } from './senseQueue.ts';

const execFileAsync = promisify(execFile);

const watchers = new Map<string, fs.FSWatcher>();
const debounceTimers = new Map<string, NodeJS.Timeout>();
const pendingFiles = new Map<string, Set<string>>();
const lastGitState = new Map<string, { branch: string; head: string }>();

let monitoringActive = false;
let gitPollTimer: NodeJS.Timeout | null = null;
let dailyTimer: NodeJS.Timeout | null = null;
let lastDailyRunDate = '';

const IGNORED_PATH_PARTS = /\/(node_modules|\.git|dist|build|\.next|\.nuxt|__pycache__|venv|\.venv|data|\.playwright-cli|html-report)\//;

function classifyChangedFiles(files: string[]): TestingMode {
  const joined = files.join(' ').toLowerCase();
  if (/package\.json|server\.|api\/|auth|middleware|schema|db\.|config/.test(joined)) {
    return 'full_regression';
  }
  return 'smart_changed';
}

function handleFsChange(projectId: string, projectName: string, filePath: string) {
  const settings = getAppSettings();
  if (!monitoringActive || !settings.autoMonitoringEnabled) return;

  let set = pendingFiles.get(projectId);
  if (!set) {
    set = new Set();
    pendingFiles.set(projectId, set);
  }
  set.add(filePath);

  const prevTimer = debounceTimers.get(projectId);
  if (prevTimer) clearTimeout(prevTimer);

  debounceTimers.set(
    projectId,
    setTimeout(() => {
      const changed = [...(pendingFiles.get(projectId) || [])];
      pendingFiles.delete(projectId);
      debounceTimers.delete(projectId);
      if (!changed.length) return;

      const mode = classifyChangedFiles(changed);
      const triggerType = changed.some((f) => /api|server|route/i.test(f))
        ? 'backend_api_modified'
        : 'source_code_changed';

      logSenseEvent(
        triggerType,
        `Detected ${changed.length} file change(s) in "${projectName}" → triggering ${mode}`,
        projectId,
        { files: changed.slice(0, 10) }
      );
      enqueueTestJob({
        projectId,
        triggerType,
        mode,
        reason: `Modified: ${changed.slice(0, 3).map((f) => path.basename(f)).join(', ')}`,
        targetFiles: changed,
      });
    }, settings.debounceMs)
  );
}

async function pollGitAndNewProjects() {
  if (!monitoringActive) return;

  // 1. Check for newly added/cloned projects inside approved directories
  const { newlyRegistered } = discoverAllApprovedProjects();
  for (const np of newlyRegistered) {
    enqueueTestJob({
      projectId: np.id,
      triggerType: 'new_project_detected',
      mode: 'quick_scan',
      reason: `Auto-discovered new project "${np.name}"`,
    });
  }

  // 2. Check Git branch or commit changes
  for (const p of listProjects()) {
    if (!p.directory || !fs.existsSync(path.join(p.directory, '.git'))) continue;
    try {
      const [{ stdout: branchOut }, { stdout: headOut }] = await Promise.all([
        execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: p.directory, timeout: 2000 }),
        execFileAsync('git', ['rev-parse', 'HEAD'], { cwd: p.directory, timeout: 2000 }).catch(() => ({ stdout: '' })),
      ]);
      const branch = branchOut.trim();
      const head = headOut.trim();
      const prev = lastGitState.get(p.id);
      lastGitState.set(p.id, { branch, head });

      if (prev && prev.branch !== branch) {
        upsertSenseProfile(p);
        logSenseEvent('git_branch_changed', `Git branch changed (${prev.branch} → ${branch}) in "${p.name}"`, p.id);
        enqueueTestJob({
          projectId: p.id,
          triggerType: 'git_branch_changed',
          mode: 'full_regression',
          reason: `Branch switched to ${branch}`,
        });
      } else if (prev && prev.head && head && prev.head !== head) {
        upsertSenseProfile(p);
        logSenseEvent('git_commit_completed', `New Git commit detected (${head.slice(0, 7)}) in "${p.name}"`, p.id);
        enqueueTestJob({
          projectId: p.id,
          triggerType: 'git_commit_completed',
          mode: 'smart_changed',
          reason: `New commit ${head.slice(0, 7)}`,
        });
      }
    } catch {
      // ignore git errors on empty repos
    }
  }
}

function checkDailySchedule() {
  if (!monitoringActive) return;
  const settings = getAppSettings();
  if (!settings.dailyCheckEnabled) return;
  const now = new Date();
  const dateKey = now.toISOString().slice(0, 10);
  if (now.getHours() === settings.dailyCheckHour && lastDailyRunDate !== dateKey) {
    lastDailyRunDate = dateKey;
    for (const p of listProjects()) {
      enqueueTestJob({
        projectId: p.id,
        triggerType: 'daily_health_check',
        mode: 'daily_health',
        reason: 'Scheduled daily health check',
        priority: 8,
      });
    }
  }
}

export function attachWatchers() {
  for (const w of watchers.values()) w.close();
  watchers.clear();

  const dirs = listApprovedDirectories().filter((d) => d.enabled);
  for (const d of dirs) {
    if (!fs.existsSync(d.path)) continue;
    try {
      const watcher = fs.watch(d.path, { recursive: true }, (_eventType, filename) => {
        if (!filename || !monitoringActive) return;
        const fullPath = path.join(d.path, filename);
        if (IGNORED_PATH_PARTS.test(fullPath + '/') || fullPath.startsWith(process.cwd())) return;
        if (!/\.(ts|tsx|js|jsx|html|css|py|php|json|env)$/.test(fullPath)) return;

        // Match owning project
        const owner = listProjects().find(
          (p) => p.directory && (fullPath === p.directory || fullPath.startsWith(path.resolve(p.directory) + path.sep))
        );
        if (owner) {
          handleFsChange(owner.id, owner.name, fullPath);
        }
      });
      watchers.set(d.path, watcher);
    } catch {
      // ignore watch failures on unsupported paths
    }
  }
}

export function startAutomaticMonitoring() {
  monitoringActive = true;
  resumeQueue();
  discoverAllApprovedProjects();
  attachWatchers();

  if (gitPollTimer) clearInterval(gitPollTimer);
  gitPollTimer = setInterval(() => void pollGitAndNewProjects(), 8000);

  if (dailyTimer) clearInterval(dailyTimer);
  dailyTimer = setInterval(checkDailySchedule, 60000);

  logSenseEvent('monitoring_started', 'Playwright Sense automatic filesystem & Git monitoring started');
}

export function pauseAutomaticMonitoring() {
  monitoringActive = false;
  pauseQueue();
  logSenseEvent('monitoring_paused', 'Playwright Sense automatic monitoring paused');
}

export function stopAutomaticMonitoring() {
  monitoringActive = false;
  for (const w of watchers.values()) w.close();
  watchers.clear();
  for (const t of debounceTimers.values()) clearTimeout(t);
  debounceTimers.clear();
  if (gitPollTimer) clearInterval(gitPollTimer);
  if (dailyTimer) clearInterval(dailyTimer);
  gitPollTimer = null;
  dailyTimer = null;
  logSenseEvent('monitoring_stopped', 'Playwright Sense automatic monitoring stopped');
}

export function getMonitoringState() {
  return {
    monitoringActive,
    watchedDirectories: [...watchers.keys()],
  };
}
