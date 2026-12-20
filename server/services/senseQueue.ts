import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Server as SocketServer } from 'socket.io';
import { db, getAppSettings, safeJsonParse } from '../db.ts';
import { runAccessibilityTest } from './accessibilityService.ts';
import { detectBugsForProject, listBugs } from './bugDetector.ts';
import { discoverApplication } from './discoveryService.ts';
import { getProject, listProjects } from './projectManager.ts';
import { runResponsiveTest } from './responsiveService.ts';
import { runSecurityScan } from './securityService.ts';
import { logSenseEvent, setProjectHealthStatus } from './senseDiscovery.ts';
import { ensureProjectReady } from './senseStartup.ts';
import { generateTestsForProject, listTestCases } from './testGenerator.ts';
import { runPlaywrightTests, stopTestRun } from './testRunner.ts';

const execFileAsync = promisify(execFile);

export type TestingMode = 'quick_scan' | 'smart_changed' | 'full_regression' | 'daily_health' | 'manual';

export interface QueueJob {
  id: string;
  projectId: string;
  projectName?: string;
  triggerType: string;
  mode: TestingMode;
  reason: string;
  targetFiles: string[];
  status: 'queued' | 'running' | 'paused' | 'completed' | 'failed' | 'cancelled';
  priority: number;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  errorMsg: string;
}

let ioRef: SocketServer | null = null;
let queuePaused = false;
let processing = false;
let activeJobId: string | null = null;
let activeRunId: string | null = null;

export function setSenseQueueSocket(io: SocketServer) {
  ioRef = io;
}

export function isQueuePaused() {
  return queuePaused;
}

export function pauseQueue() {
  queuePaused = true;
  logSenseEvent('queue_paused', 'Automatic testing queue paused by user');
  emitQueueState();
}

export function resumeQueue() {
  queuePaused = false;
  logSenseEvent('queue_resumed', 'Automatic testing queue resumed');
  emitQueueState();
  void processNextJob();
}

export function stopActiveAndClearPending() {
  if (activeRunId) {
    stopTestRun(activeRunId);
  }
  const now = new Date().toISOString();
  db.prepare(`UPDATE test_queue SET status = 'cancelled', finishedAt = ? WHERE status IN ('queued', 'running')`).run(
    now
  );
  activeJobId = null;
  processing = false;
  logSenseEvent('testing_stopped', 'Stopped active test execution and cancelled pending queued jobs');
  emitQueueState();
}

export function cancelQueuedJob(jobId: string) {
  const now = new Date().toISOString();
  db.prepare(`UPDATE test_queue SET status = 'cancelled', finishedAt = ? WHERE id = ? AND status = 'queued'`).run(
    now,
    jobId
  );
  emitQueueState();
}

export function recoverInterruptedQueue() {
  const res = db
    .prepare(`UPDATE test_queue SET status = 'queued', startedAt = NULL, errorMsg = 'Recovered after restart' WHERE status = 'running'`)
    .run();
  if (Number(res.changes) > 0) {
    logSenseEvent('queue_recovered', `Safely recovered ${res.changes} interrupted job(s) after restart`);
  }
  emitQueueState();
  setTimeout(() => void processNextJob(), 2500);
}

export function listQueueJobs(limit = 50): QueueJob[] {
  const projects = new Map(listProjects().map((p) => [p.id, p.name]));
  const rows = db.prepare('SELECT * FROM test_queue ORDER BY createdAt DESC LIMIT ?').all(limit) as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
    projectName: projects.get(r.projectId as string) || (r.projectId as string),
    triggerType: r.triggerType as string,
    mode: r.mode as TestingMode,
    reason: (r.reason as string) || '',
    targetFiles: safeJsonParse(r.targetFilesJson as string, []),
    status: r.status as QueueJob['status'],
    priority: Number(r.priority || 5),
    createdAt: r.createdAt as string,
    startedAt: (r.startedAt as string) || null,
    finishedAt: (r.finishedAt as string) || null,
    errorMsg: (r.errorMsg as string) || '',
  }));
}

function emitQueueState() {
  ioRef?.emit('sense:queue', {
    paused: queuePaused,
    activeJobId,
    jobs: listQueueJobs(40),
  });
}

export function enqueueTestJob(input: {
  projectId: string;
  triggerType: string;
  mode?: TestingMode;
  reason?: string;
  targetFiles?: string[];
  priority?: number;
}): QueueJob {
  const project = getProject(input.projectId, false);
  if (!project) throw new Error('Project not found');

  // Deduplicate identical queued jobs for same project & mode
  const existing = db
    .prepare(`SELECT id FROM test_queue WHERE projectId = ? AND mode = ? AND status = 'queued'`)
    .get(input.projectId, input.mode || 'smart_changed') as { id: string } | undefined;

  if (existing) {
    return listQueueJobs(40).find((j) => j.id === existing.id)!;
  }

  const id = `job_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO test_queue (id, projectId, triggerType, mode, reason, targetFilesJson, status, priority, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, 'queued', ?, ?)`
  ).run(
    id,
    input.projectId,
    input.triggerType,
    input.mode || 'smart_changed',
    input.reason || input.triggerType,
    JSON.stringify(input.targetFiles || []),
    input.priority ?? (input.triggerType === 'manual' ? 1 : 5),
    now
  );

  logSenseEvent('job_queued', `Queued ${input.mode || 'smart_changed'} for "${project.name}" (${input.triggerType})`, project.id);
  emitQueueState();
  void processNextJob();
  return listQueueJobs(40).find((j) => j.id === id)!;
}

async function sendDesktopNotification(title: string, body: string, urgency: 'normal' | 'critical' = 'normal') {
  const settings = getAppSettings();
  if (!settings.desktopNotifications) return;
  try {
    await execFileAsync('notify-send', ['-u', urgency, '-a', 'Playwright Sense', title, body], { timeout: 3000 });
  } catch {
    // ignore if headless / dbus not present
  }
}

async function notifyNewCriticalBugs(projectId: string, projectName: string) {
  const bugs = listBugs(projectId).filter((b) => b.severity === 'Critical' || b.severity === 'High');
  for (const b of bugs) {
    const sig = `${projectId}::${b.title}::${b.url}`;
    const prev = db.prepare('SELECT lastStatus FROM notified_bugs WHERE signature = ?').get(sig) as
      | { lastStatus: string }
      | undefined;
    if (prev && prev.lastStatus === b.status) continue;

    db.prepare('INSERT OR REPLACE INTO notified_bugs (signature, lastStatus, notifiedAt) VALUES (?, ?, ?)').run(
      sig,
      b.status,
      new Date().toISOString()
    );
    if (b.status === 'open') {
      await sendDesktopNotification(
        `${b.severity} Bug in ${projectName}`,
        `${b.bugCode}: ${b.title}`,
        b.severity === 'Critical' ? 'critical' : 'normal'
      );
    }
  }
}

async function runOptionalProjectLintersAndUnitTests(projectDir: string, projectId: string) {
  if (!projectDir || !fs.existsSync(path.join(projectDir, 'package.json'))) return;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(projectDir, 'package.json'), 'utf8')) as {
      devDependencies?: Record<string, string>;
      dependencies?: Record<string, string>;
    };
    const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
    if (deps.eslint && fs.existsSync(path.join(projectDir, 'node_modules', '.bin', 'eslint'))) {
      try {
        await execFileAsync(path.join(projectDir, 'node_modules', '.bin', 'eslint'), ['.', '--max-warnings=20'], {
          cwd: projectDir,
          timeout: 20000,
        });
        logSenseEvent('eslint_passed', 'ESLint static check passed', projectId);
      } catch (e: unknown) {
        logSenseEvent('eslint_findings', `ESLint reported issues: ${String((e as { stdout?: string }).stdout || e).slice(0, 300)}`, projectId);
      }
    }
    if (deps.vitest && fs.existsSync(path.join(projectDir, 'node_modules', '.bin', 'vitest'))) {
      try {
        await execFileAsync(path.join(projectDir, 'node_modules', '.bin', 'vitest'), ['run'], {
          cwd: projectDir,
          timeout: 30000,
        });
        logSenseEvent('vitest_passed', 'Vitest unit test suite passed', projectId);
      } catch (e: unknown) {
        logSenseEvent('vitest_failed', `Vitest failures: ${String((e as { stdout?: string }).stdout || e).slice(0, 300)}`, projectId);
      }
    }
  } catch {
    // ignore
  }
}

function isSystemOverloaded(): boolean {
  const settings = getAppSettings();
  const cpuLoadPct = (os.loadavg()[0] / Math.max(1, os.cpus().length)) * 100;
  const ramUsedPct = ((os.totalmem() - os.freemem()) / os.totalmem()) * 100;
  return cpuLoadPct > settings.maxCpuLoadPct || ramUsedPct > 90;
}

export async function processNextJob(): Promise<void> {
  if (processing || queuePaused) return;

  const nextRow = db
    .prepare(`SELECT * FROM test_queue WHERE status = 'queued' ORDER BY priority ASC, createdAt ASC LIMIT 1`)
    .get() as Record<string, unknown> | undefined;
  if (!nextRow) return;

  const jobId = nextRow.id as string;
  const projectId = nextRow.projectId as string;
  const mode = (nextRow.mode as TestingMode) || 'smart_changed';
  const triggerType = nextRow.triggerType as string;
  const targetFiles = safeJsonParse<string[]>(nextRow.targetFilesJson as string, []);

  // Pause non-manual background tests if CPU/RAM exceeds configured laptop limits
  if (triggerType !== 'manual' && isSystemOverloaded()) {
    logSenseEvent('load_throttled', 'System CPU/RAM load is high; deferring queued background test for 15s.', projectId);
    setTimeout(() => void processNextJob(), 15000);
    return;
  }

  processing = true;
  activeJobId = jobId;
  const startedAt = new Date().toISOString();
  db.prepare(`UPDATE test_queue SET status = 'running', startedAt = ? WHERE id = ?`).run(startedAt, jobId);
  setProjectHealthStatus(projectId, 'testing');
  emitQueueState();

  try {
    const prep = await ensureProjectReady(projectId);
    if (!prep.ready) {
      db.prepare(`UPDATE test_queue SET status = 'failed', finishedAt = ?, errorMsg = ? WHERE id = ?`).run(
        new Date().toISOString(),
        prep.blockedReason || 'Project not ready',
        jobId
      );
      logSenseEvent('job_blocked', `Skipped "${prep.project.name}": ${prep.blockedReason}`, projectId);
      return;
    }

    const project = prep.project;
    let passed = 0;
    let failed = 0;

    if (mode === 'quick_scan') {
      await discoverApplication(projectId);
      await detectBugsForProject(projectId);
      await runSecurityScan({ projectId, mode: 'passive' });
      await runAccessibilityTest(projectId);
    } else if (mode === 'smart_changed') {
      await discoverApplication(projectId);
      let cases = listTestCases(projectId);
      if (cases.length === 0) cases = await generateTestsForProject(projectId);

      // Select targeted module tests if changed file path matches a module name
      let targetIds: string[] | undefined;
      if (targetFiles.length > 0) {
        const lowerFiles = targetFiles.join(' ').toLowerCase();
        const matched = cases.filter((c) => lowerFiles.includes(c.module.toLowerCase()));
        if (matched.length > 0) targetIds = matched.map((m) => m.id);
      }

      const run = await runPlaywrightTests({ projectId, testIds: targetIds, type: 'smart_changed' });
      activeRunId = run.id;
      passed = run.passedTests;
      failed = run.failedTests;
      await detectBugsForProject(projectId);
      await runOptionalProjectLintersAndUnitTests(project.directory, projectId);
    } else {
      // full_regression | daily_health | manual
      await discoverApplication(projectId);
      if (listTestCases(projectId).length === 0) await generateTestsForProject(projectId);
      const run = await runPlaywrightTests({ projectId, type: mode });
      activeRunId = run.id;
      passed = run.passedTests;
      failed = run.failedTests;
      await detectBugsForProject(projectId);
      await runResponsiveTest(projectId);
      await runAccessibilityTest(projectId);
      await runSecurityScan({ projectId, mode: 'passive' });
      await runOptionalProjectLintersAndUnitTests(project.directory, projectId);
    }

    activeRunId = null;
    const openSevere = listBugs(projectId).filter(
      (b) => b.status === 'open' && (b.severity === 'Critical' || b.severity === 'High')
    ).length;

    const health = failed > 0 || openSevere > 0 ? 'attention' : 'healthy';
    setProjectHealthStatus(projectId, health);
    await notifyNewCriticalBugs(projectId, project.name);

    db.prepare(`UPDATE test_queue SET status = 'completed', finishedAt = ? WHERE id = ?`).run(
      new Date().toISOString(),
      jobId
    );
    logSenseEvent(
      'job_completed',
      `Completed ${mode} for "${project.name}" (${passed} passed, ${failed} failed, health: ${health})`,
      projectId
    );
  } catch (err) {
    activeRunId = null;
    setProjectHealthStatus(projectId, 'attention', String(err));
    db.prepare(`UPDATE test_queue SET status = 'failed', finishedAt = ?, errorMsg = ? WHERE id = ?`).run(
      new Date().toISOString(),
      String(err).slice(0, 1000),
      jobId
    );
    logSenseEvent('job_failed', `Job ${jobId} failed: ${String(err)}`, projectId);
  } finally {
    activeJobId = null;
    processing = false;
    emitQueueState();
    setTimeout(() => void processNextJob(), 400);
  }
}
