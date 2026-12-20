import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { Server as SocketServer } from 'socket.io';
import {
  ARTIFACTS_DIR,
  DATA_DIR,
  SCREENSHOTS_DIR,
  TRACES_DIR,
  VIDEOS_DIR,
  getAppSettings,
} from '../db.ts';
import { maskSensitiveText } from './security.ts';
import { inspectPlaywrightCli } from './toolInspector.ts';

const execFileAsync = promisify(execFile);

export interface BrowserSessionState {
  session: string;
  browser: 'chromium' | 'chrome' | 'firefox' | 'webkit';
  active: boolean;
  currentUrl: string;
  recordingVideo: boolean;
  recordingTrace: boolean;
  videoPath?: string;
  lastScreenshotUrl?: string;
  lastSnapshot?: string;
  currentStep: string;
  consoleLogs: string[];
  networkRequests: string[];
  executionLogs: Array<{ time: string; command: string; output: string; ok: boolean }>;
}

const sessions = new Map<string, BrowserSessionState>();
let ioRef: SocketServer | null = null;
let nativeDashboardProc: ReturnType<typeof spawn> | null = null;

export function setBrowserSocket(io: SocketServer) {
  ioRef = io;
}

function getOrCreateState(session = 'default'): BrowserSessionState {
  let state = sessions.get(session);
  if (!state) {
    state = {
      session,
      browser: 'chromium',
      active: false,
      currentUrl: 'about:blank',
      recordingVideo: false,
      recordingTrace: false,
      currentStep: 'Idle',
      consoleLogs: [],
      networkRequests: [],
      executionLogs: [],
    };
    sessions.set(session, state);
  }
  return state;
}

function emitBrowserState(state: BrowserSessionState) {
  ioRef?.emit('browser:state', state);
}

function appendExecLog(state: BrowserSessionState, command: string, output: string, ok: boolean) {
  const entry = {
    time: new Date().toISOString(),
    command: maskSensitiveText(command),
    output: maskSensitiveText(output).slice(0, 4000),
    ok,
  };
  state.executionLogs.unshift(entry);
  if (state.executionLogs.length > 100) state.executionLogs.pop();
  ioRef?.emit('browser:log', { session: state.session, ...entry });
}

export async function runPlaywrightCliRaw(
  session: string,
  args: string[],
  timeoutMs?: number
): Promise<{ stdout: string; stderr: string; ok: boolean }> {
  const caps = await inspectPlaywrightCli();
  if (!caps.installed) {
    throw new Error('playwright-cli is not installed or not found in PATH.');
  }
  const cmdName = args[0];
  if (cmdName && !cmdName.startsWith('-') && !caps.supportedFeatures.includes(cmdName)) {
    throw new Error(`Command "${cmdName}" is not supported by installed playwright-cli ${caps.version}`);
  }

  const settings = getAppSettings();
  const fullArgs = [`-s=${session}`, ...args];
  try {
    const { stdout, stderr } = await execFileAsync('playwright-cli', fullArgs, {
      cwd: DATA_DIR,
      timeout: timeoutMs ?? settings.testTimeoutMs,
      maxBuffer: 10 * 1024 * 1024,
    });
    return { stdout: stdout.trim(), stderr: stderr.trim(), ok: true };
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    return {
      stdout: (e.stdout || '').trim(),
      stderr: (e.stderr || e.message || 'Command failed').trim(),
      ok: false,
    };
  }
}

export function getBrowserSessions(): BrowserSessionState[] {
  return [...sessions.values()];
}

export async function listAllCliSessions(): Promise<string> {
  const res = await runPlaywrightCliRaw('default', ['list', '--all']);
  return res.stdout || res.stderr;
}

function parsePageUrlFromOutput(text: string): string | null {
  const m = text.match(/Page URL:\s*(\S+)/i);
  return m ? m[1] : null;
}

export async function startBrowserSession(opts: {
  session?: string;
  url?: string;
  browser?: 'chromium' | 'chrome' | 'firefox' | 'webkit';
  headed?: boolean;
  mobile?: boolean;
  persistent?: boolean;
}): Promise<BrowserSessionState> {
  const session = (opts.session || 'default').replace(/[^a-zA-Z0-9_-]/g, '') || 'default';
  const state = getOrCreateState(session);
  const browser = opts.browser || 'chromium';
  state.browser = browser;
  state.currentStep = `Launching ${browser} session "${session}"...`;
  emitBrowserState(state);

  const args = ['open'];
  if (opts.url) args.push(opts.url);
  // Map 'chromium' to default or chrome channel when system chrome is used
  if (browser === 'firefox' || browser === 'webkit' || browser === 'chrome') {
    args.push(`--browser=${browser}`);
  }
  if (opts.headed) args.push('--headed');
  if (opts.mobile) args.push('--mobile');
  if (opts.persistent) args.push('--persistent');

  const res = await runPlaywrightCliRaw(session, args, 45000);
  appendExecLog(state, `playwright-cli -s=${session} ${args.join(' ')}`, res.stdout || res.stderr, res.ok);

  if (!res.ok) {
    state.active = false;
    state.currentStep = `Launch failed: ${res.stderr}`;
    emitBrowserState(state);
    throw new Error(res.stderr || res.stdout || 'Failed to launch browser session');
  }

  state.active = true;
  state.currentUrl = parsePageUrlFromOutput(res.stdout) || opts.url || 'about:blank';
  state.currentStep = `Connected (${state.currentUrl})`;

  await captureSessionTelemetry(session).catch(() => {});
  emitBrowserState(state);
  return state;
}

export async function stopBrowserSession(session = 'default'): Promise<BrowserSessionState> {
  const state = getOrCreateState(session);
  state.currentStep = 'Closing browser session...';
  emitBrowserState(state);

  const res = await runPlaywrightCliRaw(session, ['close']);
  appendExecLog(state, `playwright-cli -s=${session} close`, res.stdout || res.stderr, res.ok);
  state.active = false;
  state.recordingVideo = false;
  state.recordingTrace = false;
  state.currentStep = 'Closed';
  emitBrowserState(state);
  return state;
}

export async function killAllBrowserSessions(): Promise<string> {
  const res = await runPlaywrightCliRaw('default', ['kill-all']);
  for (const state of sessions.values()) {
    state.active = false;
    state.recordingVideo = false;
    state.recordingTrace = false;
    state.currentStep = 'Killed';
    emitBrowserState(state);
  }
  return res.stdout || res.stderr;
}

export async function captureSessionTelemetry(session = 'default'): Promise<BrowserSessionState> {
  const state = getOrCreateState(session);
  if (!state.active) return state;

  const shotName = `live-${session}-${Date.now()}.png`;
  const shotPath = path.join(SCREENSHOTS_DIR, shotName);
  const shotRes = await runPlaywrightCliRaw(session, ['screenshot', `--filename=${shotPath}`]);
  if (shotRes.ok && fs.existsSync(shotPath)) {
    state.lastScreenshotUrl = `/artifacts/screenshots/${shotName}`;
    ioRef?.emit('browser:screenshot', { session, url: state.lastScreenshotUrl });
  }

  const [consoleRes, reqRes] = await Promise.all([
    runPlaywrightCliRaw(session, ['console']),
    runPlaywrightCliRaw(session, ['requests']),
  ]);

  if (consoleRes.ok && consoleRes.stdout) {
    state.consoleLogs = consoleRes.stdout.split('\n').filter(Boolean).slice(-100);
    ioRef?.emit('browser:console', { session, logs: state.consoleLogs });
  }
  if (reqRes.ok && reqRes.stdout) {
    state.networkRequests = reqRes.stdout.split('\n').filter(Boolean).slice(-100);
    ioRef?.emit('browser:network', { session, requests: state.networkRequests });
  }

  // Prune old live screenshots to respect Linux Mint retention settings
  pruneOldArtifacts();
  emitBrowserState(state);
  return state;
}

export async function executeBrowserAction(opts: {
  session?: string;
  command: string;
  args?: string[];
}): Promise<{ state: BrowserSessionState; output: string; ok: boolean }> {
  const session = opts.session || 'default';
  const state = getOrCreateState(session);
  const args = [opts.command, ...(opts.args || [])];

  if (opts.command === 'video-start') {
    const file = `video-${session}-${Date.now()}.webm`;
    const full = path.join(VIDEOS_DIR, file);
    args.splice(1, 0, full);
    state.videoPath = `/artifacts/videos/${file}`;
  }

  state.currentStep = `Running: ${args.join(' ')}`;
  emitBrowserState(state);

  const res = await runPlaywrightCliRaw(session, args);
  const output = res.stdout || res.stderr;
  appendExecLog(state, `playwright-cli -s=${session} ${args.join(' ')}`, output, res.ok);

  const parsedUrl = parsePageUrlFromOutput(output);
  if (parsedUrl) state.currentUrl = parsedUrl;

  if (opts.command === 'video-start' && res.ok) state.recordingVideo = true;
  if (opts.command === 'video-stop') state.recordingVideo = false;
  if (opts.command === 'tracing-start' && res.ok) state.recordingTrace = true;
  if (opts.command === 'tracing-stop') {
    state.recordingTrace = false;
    // Move any generated trace zip into TRACES_DIR if created in .playwright-cli
    try {
      const cliDir = path.join(DATA_DIR, '.playwright-cli');
      if (fs.existsSync(cliDir)) {
        for (const f of fs.readdirSync(cliDir)) {
          if (f.endsWith('.zip')) {
            const dest = path.join(TRACES_DIR, `trace-${session}-${Date.now()}.zip`);
            fs.renameSync(path.join(cliDir, f), dest);
          }
        }
      }
    } catch {
      // ignore
    }
  }
  if (opts.command === 'snapshot' && res.ok) {
    state.lastSnapshot = output;
  }

  state.currentStep = res.ok ? `Completed: ${opts.command}` : `Error: ${opts.command}`;

  if (state.active && !['close', 'kill-all', 'console', 'requests', 'screenshot'].includes(opts.command)) {
    await captureSessionTelemetry(session).catch(() => {});
  } else {
    emitBrowserState(state);
  }

  return { state, output, ok: res.ok };
}

export async function startNativePlaywrightDashboard(): Promise<{ running: boolean; message: string }> {
  if (nativeDashboardProc && !nativeDashboardProc.killed) {
    return { running: true, message: 'Playwright native dashboard is already running.' };
  }
  try {
    nativeDashboardProc = spawn('playwright-cli', ['show'], {
      cwd: DATA_DIR,
      stdio: 'ignore',
      detached: true,
    });
    nativeDashboardProc.unref();
    return { running: true, message: 'Launched Playwright native live dashboard.' };
  } catch (err) {
    return { running: false, message: String(err) };
  }
}

export function pruneOldArtifacts() {
  const settings = getAppSettings();
  const maxAgeMs = settings.retentionDays * 24 * 60 * 60 * 1000;
  const now = Date.now();

  for (const dir of [SCREENSHOTS_DIR, VIDEOS_DIR, TRACES_DIR]) {
    try {
      const files = fs
        .readdirSync(dir)
        .map((name) => {
          const full = path.join(dir, name);
          const stat = fs.statSync(full);
          return { name, full, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs);

      files.forEach((f, idx) => {
        if (now - f.mtimeMs > maxAgeMs || (dir === SCREENSHOTS_DIR && idx >= settings.maxScreenshotsPerProject * 2)) {
          fs.unlinkSync(f.full);
        }
      });
    } catch {
      // ignore
    }
  }
}

export function listArtifacts(): {
  screenshots: string[];
  videos: string[];
  traces: string[];
  reports: string[];
} {
  const listRel = (dir: string, sub: string) => {
    try {
      return fs
        .readdirSync(dir)
        .map((f) => ({ f, mtime: fs.statSync(path.join(dir, f)).mtimeMs }))
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 100)
        .map((x) => `/artifacts/${sub}/${x.f}`);
    } catch {
      return [];
    }
  };
  return {
    screenshots: listRel(SCREENSHOTS_DIR, 'screenshots'),
    videos: listRel(VIDEOS_DIR, 'videos'),
    traces: listRel(TRACES_DIR, 'traces'),
    reports: listRel(path.join(ARTIFACTS_DIR, 'reports'), 'reports'),
  };
}
