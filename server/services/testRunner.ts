import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server as SocketServer } from 'socket.io';
import { GENERATED_TESTS_DIR, db, getAppSettings, safeJsonParse } from '../db.ts';
import { getProject } from './projectManager.ts';
import { ensurePlaywrightConfig, generateTestsForProject, listTestCases } from './testGenerator.ts';

export interface TestRunRecord {
  id: string;
  projectId: string;
  type: string;
  status: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  totalTests: number;
  passedTests: number;
  failedTests: number;
  skippedTests: number;
  summary: Record<string, unknown>;
}

const activeProcesses = new Map<string, ChildProcess>();
let ioRef: SocketServer | null = null;
let uiProc: ChildProcess | null = null;
let reportProc: ChildProcess | null = null;

export function setTestRunnerSocket(io: SocketServer) {
  ioRef = io;
}

function collectFilesByExtension(dir: string, ext: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) collectFilesByExtension(full, ext, out);
    else if (entry.name.toLowerCase().endsWith(ext)) out.push(full);
  }
  return out;
}

function copyArtifactsWithNames(files: string[], destDir: string, testResultsDir: string): string[] {
  if (files.length === 0) return [];
  fs.mkdirSync(destDir, { recursive: true });
  const exported: string[] = [];
  for (const src of files) {
    const rel = path.relative(testResultsDir, src).replace(/[^a-zA-Z0-9._-]+/g, '_');
    const dest = path.join(destDir, rel);
    fs.copyFileSync(src, dest);
    exported.push(dest);
  }
  return exported;
}

function exportRunToProjectTestData(opts: {
  projectDir: string;
  runId: string;
  testDir: string;
  resultsFile: string;
  metadata: Record<string, unknown>;
}): { testDataDir: string; videos: string[]; screenshots: string[]; traces: string[] } | null {
  if (!opts.projectDir || !fs.existsSync(opts.projectDir)) return null;
  const testDataDir = path.join(opts.projectDir, 'test-data', opts.runId);
  const testResultsDir = path.join(opts.testDir, 'test-results');
  fs.mkdirSync(testDataDir, { recursive: true });

  const videos = copyArtifactsWithNames(
    collectFilesByExtension(testResultsDir, '.webm'),
    path.join(testDataDir, 'videos'),
    testResultsDir
  );
  const screenshots = copyArtifactsWithNames(
    collectFilesByExtension(testResultsDir, '.png'),
    path.join(testDataDir, 'screenshots'),
    testResultsDir
  );
  const traces = copyArtifactsWithNames(
    collectFilesByExtension(testResultsDir, '.zip'),
    path.join(testDataDir, 'traces'),
    testResultsDir
  );

  if (fs.existsSync(opts.resultsFile)) {
    fs.copyFileSync(opts.resultsFile, path.join(testDataDir, 'results.json'));
  }

  const htmlReportSrc = path.join(opts.testDir, 'html-report');
  if (fs.existsSync(htmlReportSrc)) {
    fs.cpSync(htmlReportSrc, path.join(testDataDir, 'html-report'), { recursive: true, force: true });
  }

  fs.writeFileSync(
    path.join(testDataDir, 'summary.json'),
    JSON.stringify(
      {
        ...opts.metadata,
        testDataDir,
        videos: videos.map((f) => path.relative(testDataDir, f)),
        screenshots: screenshots.map((f) => path.relative(testDataDir, f)),
        traces: traces.map((f) => path.relative(testDataDir, f)),
      },
      null,
      2
    ),
    'utf8'
  );

  return { testDataDir, videos, screenshots, traces };
}

export async function runPlaywrightTests(opts: {
  projectId: string;
  testIds?: string[];
  moduleFilter?: string;
  type?: string;
}): Promise<TestRunRecord> {
  const project = getProject(opts.projectId, false);
  if (!project) throw new Error('Project not found');

  let cases = listTestCases(opts.projectId);
  if (cases.length === 0) {
    cases = await generateTestsForProject(opts.projectId);
  }

  let selected = cases;
  if (opts.testIds && opts.testIds.length > 0) {
    const idSet = new Set(opts.testIds);
    selected = cases.filter((c) => idSet.has(c.id));
  } else if (opts.moduleFilter) {
    selected = cases.filter((c) => c.module === opts.moduleFilter);
  }

  if (selected.length === 0) {
    throw new Error('No matching test cases selected.');
  }

  const testDir = ensurePlaywrightConfig(opts.projectId, project.url);
  const resultsFile = path.join(testDir, 'results.json');
  if (fs.existsSync(resultsFile)) fs.unlinkSync(resultsFile);

  const runId = `run_${crypto.randomUUID().slice(0, 8)}`;
  const startedAt = new Date().toISOString();
  const runType = opts.type || (opts.testIds?.length ? 'selected' : opts.moduleFilter ? 'module' : 'automated');

  db.prepare(
    `INSERT INTO test_runs (id, projectId, type, status, startedAt, totalTests) VALUES (?, ?, ?, 'running', ?, ?)`
  ).run(runId, opts.projectId, runType, startedAt, selected.length);

  ioRef?.emit('test:run-started', { runId, projectId: opts.projectId, totalTests: selected.length, type: runType });

  const fileArgs = [...new Set(selected.map((c) => path.basename(c.filePath)))];
  const settings = getAppSettings();
  const startMs = Date.now();

  const exitStatus = await new Promise<{ cancelled: boolean; stdout: string; stderr: string }>((resolve) => {
    const proc = spawn(
      'npx',
      ['playwright', 'test', ...fileArgs, '--config=playwright.config.ts'],
      {
        cwd: testDir,
        shell: false,
        env: { ...process.env, FORCE_COLOR: '0' },
        stdio: ['ignore', 'pipe', 'pipe'],
      }
    );

    activeProcesses.set(runId, proc);
    let stdout = '';
    let stderr = '';
    let cancelled = false;

    const timer = setTimeout(() => {
      cancelled = true;
      proc.kill('SIGTERM');
    }, Math.max(settings.testTimeoutMs * Math.max(1, selected.length), 60000));

    proc.stdout?.on('data', (d: Buffer) => {
      const txt = d.toString();
      stdout += txt;
      ioRef?.emit('test:log', { runId, projectId: opts.projectId, line: txt });
    });
    proc.stderr?.on('data', (d: Buffer) => {
      const txt = d.toString();
      stderr += txt;
      ioRef?.emit('test:log', { runId, projectId: opts.projectId, line: txt });
    });
    proc.on('close', (code, signal) => {
      clearTimeout(timer);
      activeProcesses.delete(runId);
      if (signal === 'SIGTERM' || signal === 'SIGKILL') cancelled = true;
      resolve({ cancelled, stdout, stderr });
    });
  });

  const durationMs = Date.now() - startMs;
  const finishedAt = new Date().toISOString();

  let passedTests = 0;
  let failedTests = 0;
  let skippedTests = 0;
  const specResults: Array<{ title: string; file: string; status: string; durationMs: number; error: string }> = [];

  if (fs.existsSync(resultsFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(resultsFile, 'utf8')) as {
        suites?: Array<{
          file?: string;
          specs?: Array<{
            title: string;
            ok: boolean;
            tests?: Array<{
              results?: Array<{ status: string; duration: number; error?: { message?: string } }>;
            }>;
          }>;
        }>;
      };

      const walkSuites = (suites: typeof parsed.suites = []) => {
        for (const s of suites) {
          for (const sp of s.specs || []) {
            const lastResult = sp.tests?.[0]?.results?.slice(-1)[0];
            const status = lastResult?.status || (sp.ok ? 'passed' : 'failed');
            const err = lastResult?.error?.message || '';
            const dur = lastResult?.duration || 0;
            if (status === 'passed') passedTests++;
            else if (status === 'skipped') skippedTests++;
            else failedTests++;
            specResults.push({
              title: sp.title,
              file: s.file || '',
              status,
              durationMs: dur,
              error: err,
            });
          }
          if ((s as { suites?: typeof parsed.suites }).suites) {
            walkSuites((s as { suites?: typeof parsed.suites }).suites);
          }
        }
      };
      walkSuites(parsed.suites || []);
    } catch {
      // ignore parse failure
    }
  }

  for (const tc of selected) {
    const match = specResults.find((r) => r.title === tc.name || path.basename(tc.filePath) === path.basename(r.file));
    if (match) {
      db.prepare('UPDATE test_cases SET status = ?, lastRunAt = ?, durationMs = ?, errorMsg = ? WHERE id = ?').run(
        match.status,
        finishedAt,
        Math.round(match.durationMs),
        match.error.slice(0, 2000),
        tc.id
      );
    }
  }

  const totalTests = passedTests + failedTests + skippedTests || selected.length;
  const finalStatus = exitStatus.cancelled ? 'cancelled' : failedTests > 0 ? 'failed' : 'passed';

  let exported: ReturnType<typeof exportRunToProjectTestData> = null;
  if (project.directory) {
    try {
      exported = exportRunToProjectTestData({
        projectDir: project.directory,
        runId,
        testDir,
        resultsFile,
        metadata: {
          runId,
          projectId: opts.projectId,
          projectName: project.name,
          url: project.url,
          type: runType,
          status: finalStatus,
          startedAt,
          finishedAt,
          durationMs,
          totalTests,
          passedTests,
          failedTests,
          skippedTests,
          specResults,
        },
      });
      if (exported) {
        ioRef?.emit('test:log', {
          runId,
          projectId: opts.projectId,
          line: `\n[DevTest AI] Saved test data (${exported.videos.length} video(s), ${exported.screenshots.length} screenshot(s), ${exported.traces.length} trace(s)) to ${exported.testDataDir}\n`,
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      ioRef?.emit('test:log', {
        runId,
        projectId: opts.projectId,
        line: `\n[DevTest AI] Failed to export test-data folder: ${msg}\n`,
      });
    }
  }

  const summary = {
    htmlReportDir: path.join(testDir, 'html-report'),
    testDataDir: exported?.testDataDir || null,
    videos: exported?.videos || [],
    screenshots: exported?.screenshots || [],
    traces: exported?.traces || [],
    specResults,
    stderr: exitStatus.stderr.slice(0, 2000),
  };

  db.prepare(
    `UPDATE test_runs SET status = ?, finishedAt = ?, durationMs = ?, totalTests = ?, passedTests = ?, failedTests = ?, skippedTests = ?, summaryJson = ? WHERE id = ?`
  ).run(finalStatus, finishedAt, durationMs, totalTests, passedTests, failedTests, skippedTests, JSON.stringify(summary), runId);

  const record: TestRunRecord = {
    id: runId,
    projectId: opts.projectId,
    type: runType,
    status: finalStatus,
    startedAt,
    finishedAt,
    durationMs,
    totalTests,
    passedTests,
    failedTests,
    skippedTests,
    summary,
  };

  ioRef?.emit('test:run-finished', record);
  return record;
}

export function stopTestRun(runId: string): boolean {
  const proc = activeProcesses.get(runId);
  if (!proc) return false;
  proc.kill('SIGTERM');
  activeProcesses.delete(runId);
  return true;
}

export function listTestRuns(projectId?: string): TestRunRecord[] {
  const rows = projectId
    ? (db.prepare('SELECT * FROM test_runs WHERE projectId = ? ORDER BY startedAt DESC LIMIT 100').all(projectId) as Array<
        Record<string, unknown>
      >)
    : (db.prepare('SELECT * FROM test_runs ORDER BY startedAt DESC LIMIT 100').all() as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
    type: r.type as string,
    status: r.status as string,
    startedAt: r.startedAt as string,
    finishedAt: (r.finishedAt as string) || null,
    durationMs: Number(r.durationMs || 0),
    totalTests: Number(r.totalTests || 0),
    passedTests: Number(r.passedTests || 0),
    failedTests: Number(r.failedTests || 0),
    skippedTests: Number(r.skippedTests || 0),
    summary: safeJsonParse(r.summaryJson as string, {}),
  }));
}

export function launchPlaywrightTestUI(projectId: string): { launched: boolean; message: string } {
  const testDir = path.join(GENERATED_TESTS_DIR, projectId);
  if (!fs.existsSync(path.join(testDir, 'playwright.config.ts'))) {
    return { launched: false, message: 'Generate test cases for this project first.' };
  }
  if (uiProc && !uiProc.killed) uiProc.kill('SIGTERM');
  uiProc = spawn('npx', ['playwright', 'test', '--ui', '--ui-host=127.0.0.1'], {
    cwd: testDir,
    detached: true,
    stdio: 'ignore',
  });
  uiProc.unref();
  return { launched: true, message: 'Launched Playwright Test UI.' };
}

export function launchPlaywrightHtmlReport(projectId: string): { launched: boolean; message: string } {
  const reportDir = path.join(GENERATED_TESTS_DIR, projectId, 'html-report');
  if (!fs.existsSync(reportDir)) {
    return { launched: false, message: 'No Playwright HTML report generated yet. Run tests first.' };
  }
  if (reportProc && !reportProc.killed) reportProc.kill('SIGTERM');
  reportProc = spawn('npx', ['playwright', 'show-report', reportDir, '--host=127.0.0.1'], {
    cwd: path.join(GENERATED_TESTS_DIR, projectId),
    detached: true,
    stdio: 'ignore',
  });
  reportProc.unref();
  return { launched: true, message: 'Launched Playwright HTML Report viewer.' };
}
