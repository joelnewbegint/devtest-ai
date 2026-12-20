import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server as SocketServer } from 'socket.io';
import { db, safeJsonParse } from '../db.ts';
import {
  maskSensitiveObject,
  maskSensitiveText,
  validateProjectDirectory,
  validateServerCommand,
} from './security.ts';

export interface AuthAccountConfig {
  loginUrl?: string;
  username?: string;
  password?: string;
  token?: string;
  role?: string;
}

export interface ProjectRecord {
  id: string;
  name: string;
  url: string;
  directory: string;
  framework: string;
  packageManager: string;
  frontendCmd: string;
  backendCmd: string;
  authConfig: AuthAccountConfig;
  settings: {
    browser?: 'chromium' | 'firefox' | 'webkit';
    maxPages?: number;
    excludedPaths?: string[];
  };
  createdAt: string;
  updatedAt: string;
  serverStatus?: {
    frontendRunning: boolean;
    backendRunning: boolean;
    frontendPid?: number;
    backendPid?: number;
  };
}

interface RunningProcess {
  proc: ChildProcess;
  cmd: string;
  startedAt: string;
  logs: string[];
}

const runningProcesses = new Map<string, { frontend?: RunningProcess; backend?: RunningProcess }>();
let ioRef: SocketServer | null = null;

export function setProjectManagerSocket(io: SocketServer) {
  ioRef = io;
}

function emitServerLog(projectId: string, role: 'frontend' | 'backend', line: string) {
  const masked = maskSensitiveText(line);
  const entry = runningProcesses.get(projectId)?.[role];
  if (entry) {
    entry.logs.push(masked);
    if (entry.logs.length > 300) entry.logs.shift();
  }
  ioRef?.emit('project:log', { projectId, role, line: masked, timestamp: new Date().toISOString() });
}

function emitServerStatus(projectId: string) {
  const state = runningProcesses.get(projectId);
  ioRef?.emit('project:server-status', {
    projectId,
    frontendRunning: Boolean(state?.frontend && !state.frontend.proc.killed),
    backendRunning: Boolean(state?.backend && !state.backend.proc.killed),
    frontendPid: state?.frontend?.proc.pid,
    backendPid: state?.backend?.proc.pid,
  });
}

export function detectProjectStack(dirPath: string): {
  framework: string;
  packageManager: string;
  suggestedFrontendCmd: string;
  suggestedBackendCmd: string;
  isPwa: boolean;
} {
  const check = validateProjectDirectory(dirPath);
  if (!check.valid || !check.resolved) {
    return {
      framework: 'Unknown',
      packageManager: 'npm',
      suggestedFrontendCmd: '',
      suggestedBackendCmd: '',
      isPwa: false,
    };
  }
  const dir = check.resolved;
  let packageManager = 'npm';
  if (fs.existsSync(path.join(dir, 'pnpm-lock.yaml'))) packageManager = 'pnpm';
  else if (fs.existsSync(path.join(dir, 'yarn.lock'))) packageManager = 'yarn';
  else if (fs.existsSync(path.join(dir, 'bun.lockb'))) packageManager = 'bun';
  else if (fs.existsSync(path.join(dir, 'composer.json'))) packageManager = 'composer';
  else if (fs.existsSync(path.join(dir, 'requirements.txt')) || fs.existsSync(path.join(dir, 'pyproject.toml')))
    packageManager = 'pip';

  const pkgPath = path.join(dir, 'package.json');
  const isPwa =
    fs.existsSync(path.join(dir, 'public', 'manifest.json')) ||
    fs.existsSync(path.join(dir, 'manifest.webmanifest')) ||
    fs.existsSync(path.join(dir, 'sw.js'));

  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      const scripts = pkg.scripts || {};
      const runPrefix = packageManager === 'npm' ? 'npm run' : packageManager;

      let framework = 'Node.js';
      if (deps.next) framework = 'Next.js';
      else if (deps['@angular/core']) framework = 'Angular';
      else if (deps.vue || deps.nuxt) framework = deps.nuxt ? 'Nuxt / Vue' : 'Vue';
      else if (deps.react) framework = 'React';
      else if (deps.express || deps.fastify || deps.koa) framework = 'Node.js / Express';

      if (isPwa && !framework.includes('PWA')) framework += ' (PWA)';

      const suggestedFrontendCmd = scripts.dev
        ? `${runPrefix} dev`
        : scripts.start
        ? `${runPrefix} start`
        : '';
      const suggestedBackendCmd = scripts.server
        ? `${runPrefix} server`
        : scripts['dev:server']
        ? `${runPrefix} dev:server`
        : '';

      return { framework, packageManager, suggestedFrontendCmd, suggestedBackendCmd, isPwa };
    } catch {
      // ignore
    }
  }

  if (fs.existsSync(path.join(dir, 'artisan')) && fs.existsSync(path.join(dir, 'composer.json'))) {
    return {
      framework: 'Laravel',
      packageManager: 'composer',
      suggestedFrontendCmd: 'npm run dev',
      suggestedBackendCmd: 'php artisan serve',
      isPwa,
    };
  }

  if (fs.existsSync(path.join(dir, 'manage.py'))) {
    return {
      framework: 'Django',
      packageManager: 'pip',
      suggestedFrontendCmd: '',
      suggestedBackendCmd: 'python3 manage.py runserver',
      isPwa,
    };
  }

  if (
    fs.existsSync(path.join(dir, 'requirements.txt')) ||
    fs.existsSync(path.join(dir, 'app.py'))
  ) {
    let reqText = '';
    try {
      reqText = fs.readFileSync(path.join(dir, 'requirements.txt'), 'utf8').toLowerCase();
    } catch {
      // ignore
    }
    const framework = reqText.includes('django')
      ? 'Django'
      : reqText.includes('flask') || fs.existsSync(path.join(dir, 'app.py'))
      ? 'Flask'
      : 'Python';
    return {
      framework,
      packageManager: 'pip',
      suggestedFrontendCmd: '',
      suggestedBackendCmd: framework === 'Flask' ? 'python3 app.py' : '',
      isPwa,
    };
  }

  if (fs.existsSync(path.join(dir, 'index.html'))) {
    return {
      framework: isPwa ? 'Static Website / PWA' : 'Static Website',
      packageManager: 'static',
      suggestedFrontendCmd: 'python3 -m http.server 8080',
      suggestedBackendCmd: '',
      isPwa,
    };
  }

  return {
    framework: 'Web Application',
    packageManager,
    suggestedFrontendCmd: '',
    suggestedBackendCmd: '',
    isPwa,
  };
}

function rowToProject(row: Record<string, unknown>, maskSecrets = true): ProjectRecord {
  const auth = safeJsonParse<AuthAccountConfig>(row.authConfigJson as string, {});
  const state = runningProcesses.get(row.id as string);
  return {
    id: row.id as string,
    name: row.name as string,
    url: row.url as string,
    directory: (row.directory as string) || '',
    framework: (row.framework as string) || 'Unknown',
    packageManager: (row.packageManager as string) || 'npm',
    frontendCmd: (row.frontendCmd as string) || '',
    backendCmd: (row.backendCmd as string) || '',
    authConfig: maskSecrets ? maskSensitiveObject(auth) : auth,
    settings: safeJsonParse(row.settingsJson as string, {}),
    createdAt: row.createdAt as string,
    updatedAt: row.updatedAt as string,
    serverStatus: {
      frontendRunning: Boolean(state?.frontend && !state.frontend.proc.killed),
      backendRunning: Boolean(state?.backend && !state.backend.proc.killed),
      frontendPid: state?.frontend?.proc.pid,
      backendPid: state?.backend?.proc.pid,
    },
  };
}

export function listProjects(): ProjectRecord[] {
  const rows = db.prepare('SELECT * FROM projects ORDER BY updatedAt DESC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => rowToProject(r, true));
}

export function getProject(id: string, maskSecrets = true): ProjectRecord | null {
  const row = db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToProject(row, maskSecrets) : null;
}

export function createProject(input: {
  name: string;
  url: string;
  directory?: string;
  framework?: string;
  packageManager?: string;
  frontendCmd?: string;
  backendCmd?: string;
  authConfig?: AuthAccountConfig;
  settings?: ProjectRecord['settings'];
}): ProjectRecord {
  const dirCheck = validateProjectDirectory(input.directory || '');
  if (!dirCheck.valid) throw new Error(dirCheck.error);
  const feCheck = validateServerCommand(input.frontendCmd || '');
  if (!feCheck.valid) throw new Error(feCheck.error);
  const beCheck = validateServerCommand(input.backendCmd || '');
  if (!beCheck.valid) throw new Error(beCheck.error);

  try {
    new URL(input.url);
  } catch {
    throw new Error('Project URL must be a valid http:// or https:// URL.');
  }

  const detected = dirCheck.resolved ? detectProjectStack(dirCheck.resolved) : null;
  const id = `proj_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO projects (id, name, url, directory, framework, packageManager, frontendCmd, backendCmd, authConfigJson, settingsJson, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.name.trim(),
    input.url.trim(),
    dirCheck.resolved,
    input.framework?.trim() || detected?.framework || 'Web Application',
    input.packageManager?.trim() || detected?.packageManager || 'npm',
    input.frontendCmd?.trim() || detected?.suggestedFrontendCmd || '',
    input.backendCmd?.trim() || detected?.suggestedBackendCmd || '',
    JSON.stringify(input.authConfig || {}),
    JSON.stringify(input.settings || {}),
    now,
    now
  );

  return getProject(id, true)!;
}

export function updateProject(
  id: string,
  input: Partial<{
    name: string;
    url: string;
    directory: string;
    framework: string;
    packageManager: string;
    frontendCmd: string;
    backendCmd: string;
    authConfig: AuthAccountConfig;
    settings: ProjectRecord['settings'];
  }>
): ProjectRecord {
  const existing = getProject(id, false);
  if (!existing) throw new Error('Project not found');

  const dirCheck =
    input.directory !== undefined
      ? validateProjectDirectory(input.directory)
      : { valid: true, resolved: existing.directory };
  if (!dirCheck.valid) throw new Error(dirCheck.error);

  if (input.frontendCmd !== undefined) {
    const fe = validateServerCommand(input.frontendCmd);
    if (!fe.valid) throw new Error(fe.error);
  }
  if (input.backendCmd !== undefined) {
    const be = validateServerCommand(input.backendCmd);
    if (!be.valid) throw new Error(be.error);
  }
  if (input.url !== undefined) {
    try {
      new URL(input.url);
    } catch {
      throw new Error('Invalid project URL.');
    }
  }

  const mergedAuth = input.authConfig
    ? {
        ...existing.authConfig,
        ...Object.fromEntries(
          Object.entries(input.authConfig).filter(([, v]) => typeof v !== 'string' || !v.includes('***'))
        ),
      }
    : existing.authConfig;

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE projects SET
      name = ?, url = ?, directory = ?, framework = ?, packageManager = ?,
      frontendCmd = ?, backendCmd = ?, authConfigJson = ?, settingsJson = ?, updatedAt = ?
     WHERE id = ?`
  ).run(
    input.name?.trim() ?? existing.name,
    input.url?.trim() ?? existing.url,
    dirCheck.resolved,
    input.framework?.trim() ?? existing.framework,
    input.packageManager?.trim() ?? existing.packageManager,
    input.frontendCmd?.trim() ?? existing.frontendCmd,
    input.backendCmd?.trim() ?? existing.backendCmd,
    JSON.stringify(mergedAuth),
    JSON.stringify(input.settings ?? existing.settings),
    now,
    id
  );

  return getProject(id, true)!;
}

export async function deleteProject(id: string): Promise<void> {
  await stopProjectServers(id);
  db.prepare('DELETE FROM projects WHERE id = ?').run(id);
}

function splitCommandArgs(cmd: string): [string, string[]] {
  const parts = cmd.match(/(?:[^\s"]+|"[^"]*")+/g) || [];
  const cleaned = parts.map((p) => p.replace(/^"|"$/g, ''));
  return [cleaned[0], cleaned.slice(1)];
}

export async function startProjectServers(
  id: string,
  target: 'all' | 'frontend' | 'backend' = 'all'
): Promise<{ started: string[]; logs: string[] }> {
  const project = getProject(id, false);
  if (!project) throw new Error('Project not found');
  if (!project.directory) throw new Error('Project directory is required to start local servers.');

  const dirCheck = validateProjectDirectory(project.directory);
  if (!dirCheck.valid) throw new Error(dirCheck.error);

  const entry = runningProcesses.get(id) || {};
  runningProcesses.set(id, entry);
  const started: string[] = [];

  const launch = (role: 'frontend' | 'backend', cmd: string) => {
    if (!cmd.trim()) return;
    const check = validateServerCommand(cmd);
    if (!check.valid) throw new Error(check.error);
    if (entry[role] && !entry[role]!.proc.killed) return;

    const [bin, args] = splitCommandArgs(cmd);
    const proc = spawn(bin, args, {
      cwd: dirCheck.resolved,
      shell: false,
      detached: true,
      env: { ...process.env, FORCE_COLOR: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    entry[role] = { proc, cmd, startedAt: new Date().toISOString(), logs: [] };
    started.push(role);

    proc.stdout?.on('data', (buf: Buffer) => {
      for (const line of buf.toString().split('\n')) {
        if (line.trim()) emitServerLog(id, role, line);
      }
    });
    proc.stderr?.on('data', (buf: Buffer) => {
      for (const line of buf.toString().split('\n')) {
        if (line.trim()) emitServerLog(id, role, `[stderr] ${line}`);
      }
    });
    proc.on('exit', (code) => {
      emitServerLog(id, role, `Process exited with code ${code ?? 'null'}`);
      if (entry[role]?.proc === proc) {
        delete entry[role];
      }
      emitServerStatus(id);
    });
  };

  if ((target === 'all' || target === 'backend') && project.backendCmd) {
    launch('backend', project.backendCmd);
  }
  if ((target === 'all' || target === 'frontend') && project.frontendCmd) {
    launch('frontend', project.frontendCmd);
  }

  emitServerStatus(id);
  await new Promise((r) => setTimeout(r, 900));

  const logs = [
    ...(entry.backend?.logs.slice(-15) || []),
    ...(entry.frontend?.logs.slice(-15) || []),
  ];
  return { started, logs };
}

export async function stopProjectServers(
  id: string,
  target: 'all' | 'frontend' | 'backend' = 'all'
): Promise<void> {
  const entry = runningProcesses.get(id);
  if (!entry) return;

  const stopOne = (role: 'frontend' | 'backend') => {
    const item = entry[role];
    if (!item) return;
    try {
      if (item.proc.pid) {
        process.kill(-item.proc.pid, 'SIGTERM');
      } else {
        item.proc.kill('SIGTERM');
      }
    } catch {
      try {
        item.proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    }
    delete entry[role];
  };

  if (target === 'all' || target === 'frontend') stopOne('frontend');
  if (target === 'all' || target === 'backend') stopOne('backend');
  emitServerStatus(id);
}

export function getProjectServerLogs(id: string): { frontend: string[]; backend: string[] } {
  const entry = runningProcesses.get(id);
  return {
    frontend: entry?.frontend?.logs || [],
    backend: entry?.backend?.logs || [],
  };
}

export async function stopAllProjectServers(): Promise<void> {
  for (const id of [...runningProcesses.keys()]) {
    await stopProjectServers(id, 'all');
  }
}

export function browseDirectories(dirInput?: string): {
  current: string;
  parent: string;
  entries: Array<{ name: string; path: string; isProject: boolean }>;
} {
  const target = dirInput?.trim() ? path.resolve(dirInput.trim()) : path.join(os.homedir(), '.gemini/antigravity/scratch');
  const safeTarget = fs.existsSync(target) && fs.statSync(target).isDirectory() ? target : os.homedir();
  const entries: Array<{ name: string; path: string; isProject: boolean }> = [];

  try {
    for (const item of fs.readdirSync(safeTarget, { withFileTypes: true })) {
      if (!item.isDirectory() || item.name.startsWith('.')) continue;
      const full = path.join(safeTarget, item.name);
      const isProject =
        fs.existsSync(path.join(full, 'package.json')) ||
        fs.existsSync(path.join(full, 'index.html')) ||
        fs.existsSync(path.join(full, 'manage.py')) ||
        fs.existsSync(path.join(full, 'requirements.txt')) ||
        fs.existsSync(path.join(full, 'composer.json'));
      entries.push({ name: item.name, path: full, isProject });
    }
  } catch {
    // ignore permission errors
  }

  entries.sort((a, b) => Number(b.isProject) - Number(a.isProject) || a.name.localeCompare(b.name));
  return {
    current: safeTarget,
    parent: path.dirname(safeTarget),
    entries: entries.slice(0, 100),
  };
}
