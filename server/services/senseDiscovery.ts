import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server as SocketServer } from 'socket.io';
import { db, safeJsonParse } from '../db.ts';
import { createProject, detectProjectStack, listProjects, type ProjectRecord } from './projectManager.ts';
import { validateProjectDirectory } from './security.ts';

export interface ApprovedDirectory {
  path: string;
  enabled: boolean;
  createdAt: string;
}

export interface SenseProjectProfile {
  projectId: string;
  autoDiscovered: boolean;
  architecture: string;
  ports: number[];
  databaseType: string;
  apiRoutes: Array<{ method: string; path: string }>;
  authSystem: string;
  existingTestConfig: string;
  gitBranch: string;
  gitStatus: string;
  lastModifiedAt: string;
  healthStatus: 'healthy' | 'attention' | 'blocked' | 'testing' | 'idle';
  blockedReason: string;
  testStrategy: {
    engine: string;
    mode: string;
    checks: string[];
  };
  testPlan: Array<{ step: string; target: string; priority: 'high' | 'medium' | 'low' }>;
  testingMode: string;
  isNativeMobile: boolean;
  updatedAt: string;
}

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'vendor',
  '.git',
  'build',
  'dist',
  '.next',
  '.nuxt',
  '__pycache__',
  'venv',
  '.venv',
  '.cache',
  'coverage',
  '.playwright-cli',
  'data',
]);

const PROJECT_MARKERS = [
  'package.json',
  'vite.config.js',
  'vite.config.ts',
  'next.config.js',
  'next.config.mjs',
  'next.config.ts',
  'angular.json',
  'composer.json',
  'requirements.txt',
  'pyproject.toml',
  'manage.py',
  'Dockerfile',
  'docker-compose.yml',
  'app.json',
  'app.config.js',
  'index.html',
];

let ioRef: SocketServer | null = null;
export function setSenseDiscoverySocket(io: SocketServer) {
  ioRef = io;
}

export function logSenseEvent(
  eventType: string,
  message: string,
  projectId?: string,
  details: Record<string, unknown> = {}
) {
  const id = `evt_${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO sense_events (id, projectId, eventType, message, detailsJson, createdAt) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, projectId || null, eventType, message, JSON.stringify(details), createdAt);
  ioRef?.emit('sense:event', { id, projectId: projectId || null, eventType, message, details, createdAt });
}

export function listSenseEvents(limit = 80) {
  return (
    db.prepare('SELECT * FROM sense_events ORDER BY createdAt DESC LIMIT ?').all(limit) as Array<
      Record<string, unknown>
    >
  ).map((r) => ({
    id: r.id as string,
    projectId: (r.projectId as string) || null,
    eventType: r.eventType as string,
    message: r.message as string,
    details: safeJsonParse(r.detailsJson as string, {}),
    createdAt: r.createdAt as string,
  }));
}

export function listApprovedDirectories(): ApprovedDirectory[] {
  const rows = db.prepare('SELECT * FROM approved_directories ORDER BY createdAt ASC').all() as Array<
    Record<string, unknown>
  >;
  return rows.map((r) => ({
    path: r.path as string,
    enabled: Boolean(r.enabled),
    createdAt: r.createdAt as string,
  }));
}

export function addApprovedDirectory(dirPath: string): ApprovedDirectory {
  const check = validateProjectDirectory(dirPath);
  if (!check.valid || !check.resolved) throw new Error(check.error || 'Invalid directory');
  const sensitive = ['/Documents', '/Pictures', '/Music', '/Videos', '/Downloads'];
  // Allow user-approved directories while blocking root/system dirs (already checked in validateProjectDirectory)
  void sensitive;
  const now = new Date().toISOString();
  db.prepare('INSERT OR REPLACE INTO approved_directories (path, enabled, createdAt) VALUES (?, 1, ?)').run(
    check.resolved,
    now
  );
  logSenseEvent('directory_approved', `Approved directory for monitoring: ${check.resolved}`);
  return { path: check.resolved, enabled: true, createdAt: now };
}

export function removeApprovedDirectory(dirPath: string): void {
  db.prepare('DELETE FROM approved_directories WHERE path = ?').run(path.resolve(dirPath));
  logSenseEvent('directory_removed', `Removed directory from monitoring: ${dirPath}`);
}

function isProjectRoot(dir: string): boolean {
  // Never treat DevTest AI itself as a discovered target project to prevent recursive self-testing
  if (path.resolve(dir) === path.resolve(process.cwd())) return false;
  if (fs.existsSync(path.join(dir, '.devtest-ignore'))) return false;
  return PROJECT_MARKERS.some((m) => fs.existsSync(path.join(dir, m))) || fs.existsSync(path.join(dir, '.git'));
}

function findProjectRoots(rootDir: string, maxDepth = 3): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number) => {
    if (depth > maxDepth) return;
    if (path.resolve(dir) === path.resolve(process.cwd())) return;
    if (depth > 0 && isProjectRoot(dir)) {
      found.push(dir);
      return; // treat each project root cleanly without descending into nested subpackages unless needed
    }
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (!ent.isDirectory() || ent.name.startsWith('.') || EXCLUDED_DIRS.has(ent.name)) continue;
      walk(path.join(dir, ent.name), depth + 1);
    }
  };
  if (isProjectRoot(rootDir) && path.resolve(rootDir) !== path.resolve(process.cwd())) {
    found.push(rootDir);
  } else {
    walk(rootDir, 0);
  }
  return found;
}

export function inspectProjectMetadata(dir: string): {
  name: string;
  framework: string;
  packageManager: string;
  frontendCmd: string;
  backendCmd: string;
  architecture: string;
  ports: number[];
  databaseType: string;
  apiRoutes: Array<{ method: string; path: string }>;
  authSystem: string;
  existingTestConfig: string;
  gitBranch: string;
  gitStatus: string;
  lastModifiedAt: string;
  blockedReason: string;
  isNativeMobile: boolean;
  defaultUrl: string;
} {
  const stack = detectProjectStack(dir);
  let name = path.basename(dir);
  let framework = stack.framework;
  let architecture = 'Web Application';
  const ports = new Set<number>();
  let databaseType = 'None';
  let authSystem = 'None';
  const apiRoutes: Array<{ method: string; path: string }> = [];
  const existingTests: string[] = [];
  let blockedReason = '';
  let isNativeMobile = false;

  const pkgPath = path.join(dir, 'package.json');
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as {
        name?: string;
        dependencies?: Record<string, string>;
        devDependencies?: Record<string, string>;
        scripts?: Record<string, string>;
      };
      if (pkg.name) name = pkg.name;
      const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
      const scriptsStr = JSON.stringify(pkg.scripts || {});

      // Detect React Native / Expo
      if (deps['react-native'] || deps.expo || fs.existsSync(path.join(dir, 'app.json'))) {
        const appJsonPath = path.join(dir, 'app.json');
        const hasExpo = deps.expo || (fs.existsSync(appJsonPath) && fs.readFileSync(appJsonPath, 'utf8').includes('expo'));
        if (deps['react-native'] || hasExpo) {
          isNativeMobile = true;
          framework = hasExpo ? 'Expo / React Native' : 'React Native';
          architecture = 'Native Mobile Application';
        }
      }

      // Architecture classification
      const hasFe = Boolean(deps.react || deps.vue || deps['@angular/core'] || deps.next || deps.vite || fs.existsSync(path.join(dir, 'public', 'index.html')));
      const hasBe = Boolean(deps.express || deps.fastify || deps.koa || deps['@nestjs/core'] || fs.existsSync(path.join(dir, 'server.js')));
      if (!isNativeMobile) {
        if (hasFe && hasBe) architecture = 'Full-Stack Web App';
        else if (deps.next) architecture = 'Full-Stack SSR (Next.js)';
        else if (hasBe) architecture = 'Backend API Service';
        else if (hasFe) architecture = 'Frontend SPA';
      }

      // Database detection
      if (deps.prisma || deps['@prisma/client']) databaseType = 'Prisma';
      else if (deps.pg || deps.postgres) databaseType = 'PostgreSQL';
      else if (deps.mysql2 || deps.mysql) databaseType = 'MySQL';
      else if (deps.mongoose || deps.mongodb) databaseType = 'MongoDB';
      else if (deps['better-sqlite3'] || deps.sqlite3) databaseType = 'SQLite';

      // Auth detection
      if (deps['next-auth']) authSystem = 'NextAuth';
      else if (deps['@clerk/nextjs'] || deps['@clerk/clerk-react']) authSystem = 'Clerk';
      else if (deps.jsonwebtoken) authSystem = 'JWT';
      else if (deps.passport || deps['express-session']) authSystem = 'Session / Passport';
      else if (deps.firebase) authSystem = 'Firebase Auth';

      // Port detection from scripts
      const portMatches = scriptsStr.match(/--port[=\s]+(\d{4,5})|PORT[=\s]+(\d{4,5})/g);
      if (portMatches) {
        for (const pm of portMatches) {
          const n = Number(pm.replace(/\D/g, ''));
          if (n > 1000 && n < 65535) ports.add(n);
        }
      }

      // Check missing node_modules
      if (Object.keys(deps).length > 0 && !fs.existsSync(path.join(dir, 'node_modules'))) {
        blockedReason = `Dependencies not installed (missing node_modules). Run "${stack.packageManager} install" in ${dir}.`;
      }
    } catch {
      // ignore
    }
  }

  // Missing .env check when .env.example exists
  if (!blockedReason && fs.existsSync(path.join(dir, '.env.example')) && !fs.existsSync(path.join(dir, '.env'))) {
    blockedReason = 'Environment configuration missing (.env.example present without .env).';
  }

  // Test configs
  if (fs.existsSync(path.join(dir, 'playwright.config.ts')) || fs.existsSync(path.join(dir, 'playwright.config.js'))) {
    existingTests.push('Playwright');
  }
  if (fs.existsSync(path.join(dir, 'vitest.config.ts')) || fs.existsSync(path.join(dir, 'vitest.config.js'))) {
    existingTests.push('Vitest');
  }
  if (fs.existsSync(path.join(dir, 'jest.config.js')) || fs.existsSync(path.join(dir, 'jest.config.ts'))) {
    existingTests.push('Jest');
  }
  if (fs.existsSync(path.join(dir, 'pytest.ini'))) existingTests.push('Pytest');
  if (fs.existsSync(path.join(dir, 'phpunit.xml'))) existingTests.push('PHPUnit');

  // Scan top-level & src/server files for ports, API routes, sqlite/db hints, login routes
  let latestMtime = 0;
  const walkMeta = (cur: string, depth = 0) => {
    if (depth > 3) return;
    let ents: fs.Dirent[] = [];
    try {
      ents = fs.readdirSync(cur, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of ents) {
      if (EXCLUDED_DIRS.has(ent.name)) continue;
      const full = path.join(cur, ent.name);
      if (ent.isDirectory()) {
        walkMeta(full, depth + 1);
      } else {
        try {
          const st = fs.statSync(full);
          if (st.mtimeMs > latestMtime) latestMtime = st.mtimeMs;
          if (/\.(ts|tsx|js|jsx|py|php|html)$/.test(ent.name) && st.size < 250000) {
            const text = fs.readFileSync(full, 'utf8');
            const pMatch = text.match(/(?:\bPORT\b\s*(?:=|\|\|)\s*|listen\(\s*|port:\s*)(\d{4,5})/i);
            if (pMatch) {
              const pn = Number(pMatch[1]);
              if (pn >= 1024 && pn <= 65535) ports.add(pn);
            }
            if (databaseType === 'None' && /node:sqlite|sqlite3|DatabaseSync/i.test(text)) databaseType = 'SQLite';
            if (authSystem === 'None' && /\/api\/login|input\[type=["']password["']\]|type="password"/i.test(text)) {
              authSystem = 'Form / Endpoint Auth';
            }
            const routeRe = /\.(get|post|put|patch|delete)\(\s*['"`](\/[^'"`]+)['"`]|url\.pathname\s*===\s*['"`](\/api\/[^'"`]+)['"`]/gi;
            let rm: RegExpExecArray | null;
            while ((rm = routeRe.exec(text)) !== null) {
              const method = (rm[1] || 'GET').toUpperCase();
              const rpath = rm[2] || rm[3];
              if (rpath && !apiRoutes.some((a) => a.method === method && a.path === rpath)) {
                apiRoutes.push({ method, path: rpath });
              }
            }
          }
        } catch {
          // ignore
        }
      }
    }
  };
  walkMeta(dir);

  if (ports.size === 0) {
    if (framework.includes('Vite') || framework.includes('React') || framework.includes('Vue')) ports.add(5173);
    else if (framework.includes('Next')) ports.add(3000);
    else if (framework.includes('Angular')) ports.add(4200);
    else if (framework.includes('Flask')) ports.add(5000);
    else if (framework.includes('Django') || framework.includes('Laravel')) ports.add(8000);
    else ports.add(3000);
  }

  let gitBranch = '';
  let gitStatus = 'No Git';
  if (fs.existsSync(path.join(dir, '.git'))) {
    try {
      gitBranch = execFileSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir, timeout: 2000 })
        .toString()
        .trim();
      const porcelain = execFileSync('git', ['status', '--porcelain'], { cwd: dir, timeout: 2000 })
        .toString()
        .trim();
      gitStatus = porcelain ? `${porcelain.split('\n').length} modified` : 'Clean';
    } catch {
      gitStatus = 'Git error';
    }
  }

  const primaryPort = [...ports][0] || 3000;
  return {
    name,
    framework,
    packageManager: stack.packageManager,
    frontendCmd: stack.suggestedFrontendCmd,
    backendCmd: stack.suggestedBackendCmd,
    architecture,
    ports: [...ports],
    databaseType,
    apiRoutes,
    authSystem,
    existingTestConfig: existingTests.length ? existingTests.join(', ') : 'None',
    gitBranch,
    gitStatus,
    lastModifiedAt: latestMtime ? new Date(latestMtime).toISOString() : new Date().toISOString(),
    blockedReason,
    isNativeMobile,
    defaultUrl: `http://127.0.0.1:${primaryPort}`,
  };
}

export function buildStrategyAndPlan(meta: ReturnType<typeof inspectProjectMetadata>) {
  if (meta.isNativeMobile) {
    return {
      testStrategy: {
        engine: 'Appium / Native Android (Playwright does not drive native mobile UI)',
        mode: 'native_mobile',
        checks: ['Metro/Expo bundler check', 'Appium session (if installed)', 'Unit tests (Vitest/Jest)'],
      },
      testPlan: [
        { step: 'Verify native dependencies and Expo/React Native config', target: meta.name, priority: 'high' as const },
        { step: 'Run unit/component tests if configured', target: meta.existingTestConfig, priority: 'medium' as const },
      ],
    };
  }
  return {
    testStrategy: {
      engine: 'Playwright CLI + Playwright Test + axe-core + Lighthouse',
      mode: 'smart_changed',
      checks: [
        'Page load & zero console/HTTP errors',
        'Form validation & boundary checks',
        'Responsive viewport layout checks',
        'Accessibility (axe-core) & Passive Security',
      ],
    },
    testPlan: [
      { step: 'Start/reuse dev server and verify health endpoint', target: meta.defaultUrl, priority: 'high' as const },
      { step: 'Discover pages, forms, buttons, and API routes', target: meta.architecture, priority: 'high' as const },
      { step: 'Generate and execute Playwright regression suite', target: 'Playwright Test', priority: 'high' as const },
      { step: 'Run bug detection, responsive, accessibility & passive security checks', target: 'Quality Gates', priority: 'medium' as const },
    ],
  };
}

export function upsertSenseProfile(project: ProjectRecord): SenseProjectProfile {
  const meta = project.directory && fs.existsSync(project.directory) ? inspectProjectMetadata(project.directory) : null;
  const existing = getSenseProfile(project.id);
  const now = new Date().toISOString();

  if (!meta) {
    const fallback: SenseProjectProfile = existing || {
      projectId: project.id,
      autoDiscovered: false,
      architecture: 'Remote / Custom URL',
      ports: [],
      databaseType: 'Unknown',
      apiRoutes: [],
      authSystem: project.authConfig?.username ? 'Configured Account' : 'None',
      existingTestConfig: 'None',
      gitBranch: '',
      gitStatus: 'Remote',
      lastModifiedAt: project.updatedAt,
      healthStatus: 'idle',
      blockedReason: '',
      testStrategy: { engine: 'Playwright CLI + Playwright Test', mode: 'manual', checks: ['Live URL E2E checks'] },
      testPlan: [{ step: 'Run application discovery & Playwright checks', target: project.url, priority: 'high' }],
      testingMode: 'manual',
      isNativeMobile: false,
      updatedAt: now,
    };
    db.prepare(
      `INSERT OR REPLACE INTO sense_project_profiles (
        projectId, autoDiscovered, architecture, portsJson, databaseType, apiRoutesJson, authSystem,
        existingTestConfig, gitBranch, gitStatus, lastModifiedAt, healthStatus, blockedReason,
        testStrategyJson, testPlanJson, testingMode, isNativeMobile, updatedAt
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      project.id,
      fallback.autoDiscovered ? 1 : 0,
      fallback.architecture,
      JSON.stringify(fallback.ports),
      fallback.databaseType,
      JSON.stringify(fallback.apiRoutes),
      fallback.authSystem,
      fallback.existingTestConfig,
      fallback.gitBranch,
      fallback.gitStatus,
      fallback.lastModifiedAt,
      fallback.healthStatus,
      fallback.blockedReason,
      JSON.stringify(fallback.testStrategy),
      JSON.stringify(fallback.testPlan),
      fallback.testingMode,
      fallback.isNativeMobile ? 1 : 0,
      now
    );
    return fallback;
  }

  const { testStrategy, testPlan } = buildStrategyAndPlan(meta);
  const healthStatus: SenseProjectProfile['healthStatus'] = meta.blockedReason
    ? 'blocked'
    : existing?.healthStatus && existing.healthStatus !== 'blocked'
    ? existing.healthStatus
    : 'idle';

  db.prepare(
    `INSERT OR REPLACE INTO sense_project_profiles (
      projectId, autoDiscovered, architecture, portsJson, databaseType, apiRoutesJson, authSystem,
      existingTestConfig, gitBranch, gitStatus, lastModifiedAt, healthStatus, blockedReason,
      testStrategyJson, testPlanJson, testingMode, isNativeMobile, updatedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    project.id,
    existing?.autoDiscovered ? 1 : 1,
    meta.architecture,
    JSON.stringify(meta.ports),
    meta.databaseType,
    JSON.stringify(meta.apiRoutes),
    meta.authSystem,
    meta.existingTestConfig,
    meta.gitBranch,
    meta.gitStatus,
    meta.lastModifiedAt,
    healthStatus,
    meta.blockedReason,
    JSON.stringify(testStrategy),
    JSON.stringify(testPlan),
    existing?.testingMode || 'smart_changed',
    meta.isNativeMobile ? 1 : 0,
    now
  );

  return getSenseProfile(project.id)!;
}

export function setProjectHealthStatus(
  projectId: string,
  healthStatus: SenseProjectProfile['healthStatus'],
  blockedReason = ''
) {
  const now = new Date().toISOString();
  db.prepare(`UPDATE sense_project_profiles SET healthStatus = ?, blockedReason = ?, updatedAt = ? WHERE projectId = ?`).run(
    healthStatus,
    blockedReason,
    now,
    projectId
  );
  ioRef?.emit('sense:project-updated', { projectId, healthStatus, blockedReason });
}

export function getSenseProfile(projectId: string): SenseProjectProfile | null {
  const r = db.prepare('SELECT * FROM sense_project_profiles WHERE projectId = ?').get(projectId) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  return {
    projectId: r.projectId as string,
    autoDiscovered: Boolean(r.autoDiscovered),
    architecture: r.architecture as string,
    ports: safeJsonParse(r.portsJson as string, []),
    databaseType: r.databaseType as string,
    apiRoutes: safeJsonParse(r.apiRoutesJson as string, []),
    authSystem: r.authSystem as string,
    existingTestConfig: r.existingTestConfig as string,
    gitBranch: r.gitBranch as string,
    gitStatus: r.gitStatus as string,
    lastModifiedAt: r.lastModifiedAt as string,
    healthStatus: r.healthStatus as SenseProjectProfile['healthStatus'],
    blockedReason: (r.blockedReason as string) || '',
    testStrategy: safeJsonParse(r.testStrategyJson as string, { engine: '', mode: '', checks: [] }),
    testPlan: safeJsonParse(r.testPlanJson as string, []),
    testingMode: (r.testingMode as string) || 'smart_changed',
    isNativeMobile: Boolean(r.isNativeMobile),
    updatedAt: r.updatedAt as string,
  };
}

export function discoverAllApprovedProjects(): {
  discovered: ProjectRecord[];
  newlyRegistered: ProjectRecord[];
} {
  const dirs = listApprovedDirectories().filter((d) => d.enabled);
  const existing = listProjects();
  const byDir = new Map(existing.filter((p) => p.directory).map((p) => [path.resolve(p.directory), p]));
  const discovered: ProjectRecord[] = [];
  const newlyRegistered: ProjectRecord[] = [];

  for (const d of dirs) {
    if (!fs.existsSync(d.path)) continue;
    const roots = findProjectRoots(d.path, 3);
    for (const root of roots) {
      const resolved = path.resolve(root);
      let project = byDir.get(resolved);
      if (!project) {
        const meta = inspectProjectMetadata(resolved);
        project = createProject({
          name: meta.name,
          url: meta.defaultUrl,
          directory: resolved,
          framework: meta.framework,
          packageManager: meta.packageManager,
          frontendCmd: meta.frontendCmd,
          backendCmd: meta.backendCmd,
        });
        byDir.set(resolved, project);
        newlyRegistered.push(project);
        logSenseEvent(
          'new_project_detected',
          `Auto-discovered and registered "${project.name}" (${meta.framework})`,
          project.id,
          { directory: resolved, architecture: meta.architecture }
        );
      }
      upsertSenseProfile(project);
      discovered.push(project);
    }
  }

  // Ensure manually added projects also have profiles
  for (const p of existing) {
    if (!getSenseProfile(p.id)) upsertSenseProfile(p);
  }

  return { discovered, newlyRegistered };
}
