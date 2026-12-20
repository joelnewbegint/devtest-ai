import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const ARTIFACTS_DIR = path.join(DATA_DIR, 'artifacts');
export const SCREENSHOTS_DIR = path.join(ARTIFACTS_DIR, 'screenshots');
export const VIDEOS_DIR = path.join(ARTIFACTS_DIR, 'videos');
export const TRACES_DIR = path.join(ARTIFACTS_DIR, 'traces');
export const REPORTS_DIR = path.join(ARTIFACTS_DIR, 'reports');
export const GENERATED_TESTS_DIR = path.join(DATA_DIR, 'generated-tests');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

for (const dir of [
  DATA_DIR,
  ARTIFACTS_DIR,
  SCREENSHOTS_DIR,
  VIDEOS_DIR,
  TRACES_DIR,
  REPORTS_DIR,
  GENERATED_TESTS_DIR,
  BACKUPS_DIR,
]) {
  fs.mkdirSync(dir, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'devtest.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS projects (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    url TEXT NOT NULL,
    directory TEXT DEFAULT '',
    framework TEXT DEFAULT 'Unknown',
    packageManager TEXT DEFAULT 'npm',
    frontendCmd TEXT DEFAULT '',
    backendCmd TEXT DEFAULT '',
    authConfigJson TEXT DEFAULT '{}',
    settingsJson TEXT DEFAULT '{}',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS discovery_maps (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    discoveredAt TEXT NOT NULL,
    pagesJson TEXT NOT NULL,
    linksJson TEXT NOT NULL,
    formsJson TEXT NOT NULL,
    buttonsJson TEXT NOT NULL,
    apisJson TEXT NOT NULL,
    rolesJson TEXT NOT NULL,
    workflowsJson TEXT NOT NULL,
    coverageJson TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS test_cases (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    name TEXT NOT NULL,
    module TEXT NOT NULL,
    category TEXT NOT NULL,
    filePath TEXT NOT NULL,
    code TEXT NOT NULL,
    status TEXT DEFAULT 'pending',
    lastRunAt TEXT,
    durationMs INTEGER DEFAULT 0,
    errorMsg TEXT DEFAULT '',
    createdAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS test_runs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    type TEXT NOT NULL,
    status TEXT NOT NULL,
    startedAt TEXT NOT NULL,
    finishedAt TEXT,
    durationMs INTEGER DEFAULT 0,
    totalTests INTEGER DEFAULT 0,
    passedTests INTEGER DEFAULT 0,
    failedTests INTEGER DEFAULT 0,
    skippedTests INTEGER DEFAULT 0,
    summaryJson TEXT DEFAULT '{}',
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS bugs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    runId TEXT,
    bugCode TEXT NOT NULL,
    title TEXT NOT NULL,
    severity TEXT NOT NULL,
    module TEXT NOT NULL,
    url TEXT NOT NULL,
    reproStepsJson TEXT NOT NULL,
    expectedResult TEXT NOT NULL,
    actualResult TEXT NOT NULL,
    consoleErrorsJson TEXT DEFAULT '[]',
    networkEvidenceJson TEXT DEFAULT '[]',
    screenshotPath TEXT DEFAULT '',
    tracePath TEXT DEFAULT '',
    possibleRootCause TEXT DEFAULT '',
    suggestedFix TEXT DEFAULT '',
    affectedFile TEXT DEFAULT '',
    status TEXT DEFAULT 'open',
    createdAt TEXT NOT NULL,
    updatedAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS fix_history (
    id TEXT PRIMARY KEY,
    bugId TEXT NOT NULL,
    projectId TEXT NOT NULL,
    provider TEXT NOT NULL,
    explanation TEXT NOT NULL,
    rootCause TEXT NOT NULL,
    filePath TEXT NOT NULL,
    originalCode TEXT NOT NULL,
    proposedCode TEXT NOT NULL,
    diffText TEXT NOT NULL,
    backupPath TEXT DEFAULT '',
    status TEXT NOT NULL,
    createdAt TEXT NOT NULL,
    appliedAt TEXT,
    verifiedAt TEXT,
    FOREIGN KEY(bugId) REFERENCES bugs(id) ON DELETE CASCADE,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS api_requests (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    collection TEXT DEFAULT 'Default',
    name TEXT NOT NULL,
    method TEXT NOT NULL,
    url TEXT NOT NULL,
    headersJson TEXT DEFAULT '{}',
    queryJson TEXT DEFAULT '{}',
    bodyJson TEXT DEFAULT '',
    authJson TEXT DEFAULT '{}',
    assertionsJson TEXT DEFAULT '[]',
    lastStatus INTEGER,
    lastDurationMs INTEGER,
    lastResponseJson TEXT DEFAULT '{}',
    createdAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS responsive_runs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    url TEXT NOT NULL,
    resultsJson TEXT NOT NULL,
    issuesCount INTEGER DEFAULT 0,
    createdAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS performance_runs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    url TEXT NOT NULL,
    engine TEXT NOT NULL,
    score REAL DEFAULT 0,
    fcpMs REAL DEFAULT 0,
    lcpMs REAL DEFAULT 0,
    cls REAL DEFAULT 0,
    tbtMs REAL DEFAULT 0,
    speedIndexMs REAL DEFAULT 0,
    requestCount INTEGER DEFAULT 0,
    totalBytes INTEGER DEFAULT 0,
    slowApisJson TEXT DEFAULT '[]',
    largeImagesJson TEXT DEFAULT '[]',
    renderBlockingJson TEXT DEFAULT '[]',
    suggestionsJson TEXT DEFAULT '[]',
    createdAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS security_runs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    url TEXT NOT NULL,
    mode TEXT NOT NULL,
    score REAL DEFAULT 0,
    findingsJson TEXT DEFAULT '[]',
    dependencyAuditJson TEXT DEFAULT '{}',
    headersJson TEXT DEFAULT '{}',
    cookiesJson TEXT DEFAULT '[]',
    corsJson TEXT DEFAULT '{}',
    createdAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS accessibility_runs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    url TEXT NOT NULL,
    engine TEXT NOT NULL,
    score REAL DEFAULT 0,
    violationsJson TEXT DEFAULT '[]',
    passesCount INTEGER DEFAULT 0,
    incompleteCount INTEGER DEFAULT 0,
    createdAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS load_runs (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    url TEXT NOT NULL,
    engine TEXT NOT NULL,
    vus INTEGER DEFAULT 5,
    durationSec INTEGER DEFAULT 10,
    rps REAL DEFAULT 0,
    avgMs REAL DEFAULT 0,
    p95Ms REAL DEFAULT 0,
    errorRate REAL DEFAULT 0,
    successCount INTEGER DEFAULT 0,
    failCount INTEGER DEFAULT 0,
    rawJson TEXT DEFAULT '{}',
    createdAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    runId TEXT,
    title TEXT NOT NULL,
    format TEXT NOT NULL,
    filePath TEXT NOT NULL,
    summaryJson TEXT DEFAULT '{}',
    createdAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    valueJson TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS approved_directories (
    path TEXT PRIMARY KEY,
    enabled INTEGER DEFAULT 1,
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sense_project_profiles (
    projectId TEXT PRIMARY KEY,
    autoDiscovered INTEGER DEFAULT 0,
    architecture TEXT DEFAULT 'Web Application',
    portsJson TEXT DEFAULT '[]',
    databaseType TEXT DEFAULT 'None',
    apiRoutesJson TEXT DEFAULT '[]',
    authSystem TEXT DEFAULT 'None',
    existingTestConfig TEXT DEFAULT 'None',
    gitBranch TEXT DEFAULT '',
    gitStatus TEXT DEFAULT '',
    lastModifiedAt TEXT DEFAULT '',
    healthStatus TEXT DEFAULT 'idle',
    blockedReason TEXT DEFAULT '',
    testStrategyJson TEXT DEFAULT '{}',
    testPlanJson TEXT DEFAULT '[]',
    testingMode TEXT DEFAULT 'smart_changed',
    isNativeMobile INTEGER DEFAULT 0,
    updatedAt TEXT NOT NULL,
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS test_queue (
    id TEXT PRIMARY KEY,
    projectId TEXT NOT NULL,
    triggerType TEXT NOT NULL,
    mode TEXT NOT NULL,
    reason TEXT DEFAULT '',
    targetFilesJson TEXT DEFAULT '[]',
    status TEXT NOT NULL,
    priority INTEGER DEFAULT 5,
    createdAt TEXT NOT NULL,
    startedAt TEXT,
    finishedAt TEXT,
    errorMsg TEXT DEFAULT '',
    FOREIGN KEY(projectId) REFERENCES projects(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS sense_events (
    id TEXT PRIMARY KEY,
    projectId TEXT,
    eventType TEXT NOT NULL,
    message TEXT NOT NULL,
    detailsJson TEXT DEFAULT '{}',
    createdAt TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS notified_bugs (
    signature TEXT PRIMARY KEY,
    lastStatus TEXT NOT NULL,
    notifiedAt TEXT NOT NULL
  );
`);

// Seed user-approved default development directory if empty and present
const approvedCount = (db.prepare('SELECT COUNT(*) as c FROM approved_directories').get() as { c: number }).c;
const defaultProjectsDir = process.env.DEVTEST_PROJECTS_DIR || path.join(os.homedir(), 'Projects');
if (approvedCount === 0 && fs.existsSync(defaultProjectsDir)) {
  db.prepare('INSERT OR IGNORE INTO approved_directories (path, enabled, createdAt) VALUES (?, 1, ?)').run(
    path.resolve(defaultProjectsDir),
    new Date().toISOString()
  );
}

export interface AppSettings {
  maxParallelBrowsers: number;
  maxConcurrentProjects: number;
  maxCpuLoadPct: number;
  debounceMs: number;
  dailyCheckEnabled: boolean;
  dailyCheckHour: number;
  desktopNotifications: boolean;
  autoMonitoringEnabled: boolean;
  lowResourceMode: boolean;
  testTimeoutMs: number;
  retentionDays: number;
  maxScreenshotsPerProject: number;
  ollamaUrl: string;
  ollamaModel: string;
  aiProvider: 'auto' | 'ollama' | 'rule_based';
  defaultBrowser: 'chromium' | 'firefox' | 'webkit';
}

export const DEFAULT_SETTINGS: AppSettings = {
  maxParallelBrowsers: 2,
  maxConcurrentProjects: 1,
  maxCpuLoadPct: 85,
  debounceMs: 2500,
  dailyCheckEnabled: true,
  dailyCheckHour: 9,
  desktopNotifications: true,
  autoMonitoringEnabled: true,
  lowResourceMode: true,
  testTimeoutMs: 30000,
  retentionDays: 14,
  maxScreenshotsPerProject: 100,
  ollamaUrl: 'http://127.0.0.1:11434',
  ollamaModel: 'qwen2.5-coder:7b',
  aiProvider: 'auto',
  defaultBrowser: 'chromium',
};

export function getAppSettings(): AppSettings {
  const row = db.prepare('SELECT valueJson FROM settings WHERE key = ?').get('app') as
    | { valueJson: string }
    | undefined;
  if (!row) {
    db.prepare('INSERT OR REPLACE INTO settings (key, valueJson) VALUES (?, ?)').run(
      'app',
      JSON.stringify(DEFAULT_SETTINGS)
    );
    return { ...DEFAULT_SETTINGS };
  }
  try {
    return { ...DEFAULT_SETTINGS, ...JSON.parse(row.valueJson) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveAppSettings(partial: Partial<AppSettings>): AppSettings {
  const next = { ...getAppSettings(), ...partial };
  db.prepare('INSERT OR REPLACE INTO settings (key, valueJson) VALUES (?, ?)').run(
    'app',
    JSON.stringify(next)
  );
  return next;
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}
