export type ModuleId =
  | 'overview'
  | 'sense'
  | 'projects'
  | 'browser'
  | 'tests'
  | 'bugs'
  | 'fixer'
  | 'api'
  | 'responsive'
  | 'performance'
  | 'security'
  | 'accessibility'
  | 'load'
  | 'history'
  | 'reports'
  | 'settings';

export interface Project {
  id: string;
  name: string;
  url: string;
  directory: string;
  framework: string;
  packageManager: string;
  frontendCmd: string;
  backendCmd: string;
  authConfig: {
    loginUrl?: string;
    username?: string;
    password?: string;
    token?: string;
    role?: string;
  };
  settings: {
    browser?: 'chromium' | 'firefox' | 'webkit';
    maxPages?: number;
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

export interface SystemTelemetry {
  hostname: string;
  platform: string;
  osRelease: string;
  cpuModel: string;
  cpuCores: number;
  loadAvg1m: number;
  ramTotalGb: number;
  ramUsedGb: number;
  ramFreeGb: number;
  ramUsagePct: number;
  gpuName: string | null;
  gpuMemory: string | null;
  artifactsSizeMb: number;
}

export interface ToolStatus {
  id: string;
  name: string;
  category: string;
  installed: boolean;
  version?: string;
  details: string;
  installHint?: string;
}

export interface PlaywrightCliInfo {
  installed: boolean;
  version: string;
  binaryPath: string;
  categories: Record<string, Array<{ name: string; usage: string; description: string; category: string }>>;
  commands: Array<{ name: string; usage: string; description: string; category: string }>;
  supportedFeatures: string[];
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

export interface OverviewData {
  metrics: {
    totalProjects: number;
    totalDiscoveredPages: number;
    totalTestCases: number;
    passedTests: number;
    failedTests: number;
    skippedTests: number;
    passRate: number;
    criticalBugs: number;
    highBugs: number;
    mediumBugs: number;
    lowBugs: number;
    fixedBugs: number;
    unresolvedBugs: number;
    avgPageLoadMs: number;
    avgApiResponseMs: number;
    performanceScore: number | null;
    accessibilityScore: number | null;
    lastExecutionDurationMs: number;
    totalRunsCount: number;
  };
  charts: {
    testResults: Array<{ name: string; value: number }>;
    bugSeverity: Array<{ name: string; count: number }>;
    moduleResults: Array<{ module: string; passed: number; failed: number; pending: number }>;
    perfTrends: Array<{ date: string; score: number; lcpMs: number; fcpMs: number }>;
    historyChart: Array<{ name: string; passed: number; failed: number; durationSec: number }>;
  };
}

export interface BrowserSession {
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

export interface DiscoveryMap {
  id: string;
  projectId: string;
  discoveredAt: string;
  pages: Array<{ url: string; pathname: string; title: string; status: number; loadTimeMs: number; depth: number }>;
  links: Array<{ pageUrl: string; text: string; href: string; internal: boolean }>;
  forms: Array<{
    pageUrl: string;
    action: string;
    method: string;
    inputs: Array<{ name: string; type: string; label: string; required: boolean; placeholder: string }>;
  }>;
  buttons: Array<{ pageUrl: string; text: string; type: string; disabled: boolean }>;
  apis: Array<{ method: string; url: string; source: string; status?: number }>;
  roles: string[];
  workflows: Array<{ name: string; type: string; entryUrl: string; steps: string[] }>;
  coverage: {
    discoveredPages: number;
    discoveredForms: number;
    discoveredButtons: number;
    discoveredApis: number;
    dialogsCount: number;
    dropdownsCount: number;
    fileOpsCount: number;
    modules: string[];
  };
}

export interface TestCase {
  id: string;
  projectId: string;
  name: string;
  module: string;
  category: string;
  filePath: string;
  code: string;
  status: string;
  lastRunAt: string | null;
  durationMs: number;
  errorMsg: string;
}

export interface TestRun {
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

export interface BugItem {
  id: string;
  projectId: string;
  bugCode: string;
  title: string;
  severity: 'Critical' | 'High' | 'Medium' | 'Low';
  module: string;
  url: string;
  reproSteps: string[];
  expectedResult: string;
  actualResult: string;
  consoleErrors: string[];
  networkEvidence: Array<{ method: string; url: string; status: number }>;
  screenshotPath: string;
  tracePath: string;
  possibleRootCause: string;
  suggestedFix: string;
  affectedFile: string;
  status: 'open' | 'analyzing' | 'fix_proposed' | 'fixed' | 'verified' | 'ignored';
  createdAt: string;
  updatedAt: string;
}

export interface FixProposal {
  id: string;
  bugId: string;
  projectId: string;
  provider: string;
  explanation: string;
  rootCause: string;
  filePath: string;
  originalCode: string;
  proposedCode: string;
  diffText: string;
  backupPath: string;
  status: 'proposed' | 'approved' | 'applied' | 'rolled_back' | 'verified';
  createdAt: string;
  appliedAt: string | null;
  verifiedAt: string | null;
}

export interface ReportItem {
  id: string;
  projectId: string;
  title: string;
  format: 'html' | 'pdf' | 'csv' | 'json';
  downloadUrl: string;
  summary: Record<string, unknown>;
  createdAt: string;
}
