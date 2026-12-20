import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ARTIFACTS_DIR, getAppSettings } from '../db.ts';

const execFileAsync = promisify(execFile);

export interface PlaywrightCliCommand {
  name: string;
  usage: string;
  description: string;
  category: string;
}

export interface PlaywrightCliCapabilities {
  installed: boolean;
  version: string;
  binaryPath: string;
  categories: Record<string, PlaywrightCliCommand[]>;
  commands: PlaywrightCliCommand[];
  supportedFeatures: string[];
  rawHelp: string;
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

let cachedCliCaps: PlaywrightCliCapabilities | null = null;

async function which(bin: string): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync('which', [bin], { timeout: 3000 });
    return stdout.trim().split('\n')[0] || null;
  } catch {
    return null;
  }
}

export async function inspectPlaywrightCli(forceRefresh = false): Promise<PlaywrightCliCapabilities> {
  if (cachedCliCaps && !forceRefresh) return cachedCliCaps;

  const binPath = (await which('playwright-cli')) || '';
  if (!binPath) {
    cachedCliCaps = {
      installed: false,
      version: '',
      binaryPath: '',
      categories: {},
      commands: [],
      supportedFeatures: [],
      rawHelp: '',
    };
    return cachedCliCaps;
  }

  let version = 'unknown';
  let rawHelp = '';
  try {
    const { stdout } = await execFileAsync('playwright-cli', ['--version'], { timeout: 5000 });
    version = stdout.trim();
  } catch {
    // ignore
  }
  try {
    const { stdout } = await execFileAsync('playwright-cli', ['--help'], { timeout: 5000 });
    rawHelp = stdout;
  } catch {
    // ignore
  }

  const categories: Record<string, PlaywrightCliCommand[]> = {};
  const commands: PlaywrightCliCommand[] = [];
  let currentCategory = 'General';

  for (const line of rawHelp.split('\n')) {
    const sectionMatch = line.match(/^([A-Za-z0-9 ]+):\s*$/);
    if (sectionMatch && !line.startsWith('Usage:')) {
      currentCategory = sectionMatch[1].trim();
      if (!categories[currentCategory]) categories[currentCategory] = [];
      continue;
    }
    const cmdMatch = line.match(/^\s{2}([a-z0-9-]+(?:\s+[^\s]+)*)\s{2,}(.+)$/);
    if (cmdMatch && currentCategory !== 'Usage') {
      const usage = cmdMatch[1].trim();
      const name = usage.split(/\s+/)[0];
      const description = cmdMatch[2].trim();
      const item: PlaywrightCliCommand = { name, usage, description, category: currentCategory };
      commands.push(item);
      if (!categories[currentCategory]) categories[currentCategory] = [];
      categories[currentCategory].push(item);
    }
  }

  const supportedFeatures = commands.map((c) => c.name);
  cachedCliCaps = {
    installed: true,
    version,
    binaryPath: binPath,
    categories,
    commands,
    supportedFeatures,
    rawHelp,
  };
  return cachedCliCaps;
}

function getDirSizeBytes(dir: string): number {
  let total = 0;
  try {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) total += getDirSizeBytes(full);
      else total += fs.statSync(full).size;
    }
  } catch {
    // ignore
  }
  return total;
}

export async function getSystemTelemetry(): Promise<SystemTelemetry> {
  const cpus = os.cpus();
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;

  let osRelease = `${os.type()} ${os.release()}`;
  try {
    const raw = fs.readFileSync('/etc/os-release', 'utf8');
    const pretty = raw.match(/PRETTY_NAME="([^"]+)"/);
    if (pretty) osRelease = pretty[1];
  } catch {
    // ignore
  }

  let gpuName: string | null = null;
  let gpuMemory: string | null = null;
  try {
    const { stdout } = await execFileAsync(
      'nvidia-smi',
      ['--query-gpu=name,memory.total', '--format=csv,noheader'],
      { timeout: 2500 }
    );
    const first = stdout.trim().split('\n')[0];
    if (first) {
      const parts = first.split(',').map((s) => s.trim());
      gpuName = parts[0] || null;
      gpuMemory = parts[1] || null;
    }
  } catch {
    // fallback to lspci if available
    try {
      const { stdout } = await execFileAsync('lspci', [], { timeout: 2500 });
      const line = stdout
        .split('\n')
        .find((l) => /VGA|3D controller/i.test(l) && /NVIDIA|RTX|GeForce/i.test(l));
      if (line) gpuName = line.split(':').slice(2).join(':').trim();
    } catch {
      // ignore
    }
  }

  return {
    hostname: os.hostname(),
    platform: os.platform(),
    osRelease,
    cpuModel: cpus[0]?.model || 'Unknown CPU',
    cpuCores: cpus.length,
    loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
    ramTotalGb: Number((totalMem / 1024 ** 3).toFixed(2)),
    ramUsedGb: Number((usedMem / 1024 ** 3).toFixed(2)),
    ramFreeGb: Number((freeMem / 1024 ** 3).toFixed(2)),
    ramUsagePct: Number(((usedMem / totalMem) * 100).toFixed(1)),
    gpuName,
    gpuMemory,
    artifactsSizeMb: Number((getDirSizeBytes(ARTIFACTS_DIR) / 1024 ** 2).toFixed(2)),
  };
}

export async function inspectToolsStatus(): Promise<ToolStatus[]> {
  const settings = getAppSettings();
  const cli = await inspectPlaywrightCli();

  const [
    nodePath,
    npmPath,
    gitPath,
    chromePath,
    firefoxPath,
    k6Path,
    zapPath,
    ollamaPath,
    eslintPath,
    vitestPath,
    appiumPath,
    adbPath,
    notifyPath,
  ] = await Promise.all([
    which('node'),
    which('npm'),
    which('git'),
    which('google-chrome').then((p) => p || which('chromium')),
    which('firefox'),
    which('k6'),
    which('zaproxy').then((p) => p || which('zap.sh')),
    which('ollama'),
    which('eslint'),
    which('vitest'),
    which('appium'),
    which('adb'),
    which('notify-send'),
  ]);

  let playwrightVersion = 'unknown';
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'node_modules/playwright/package.json'), 'utf8')
    );
    playwrightVersion = pkg.version;
  } catch {
    // ignore
  }

  let lighthouseVersion = 'unknown';
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'node_modules/lighthouse/package.json'), 'utf8')
    );
    lighthouseVersion = pkg.version;
  } catch {
    // ignore
  }

  let axeVersion = 'unknown';
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.resolve(process.cwd(), 'node_modules/axe-core/package.json'), 'utf8')
    );
    axeVersion = pkg.version;
  } catch {
    // ignore
  }

  let ollamaRunning = false;
  let ollamaModels: string[] = [];
  try {
    const resp = await fetch(`${settings.ollamaUrl.replace(/\/$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(1500),
    });
    if (resp.ok) {
      ollamaRunning = true;
      const data = (await resp.json()) as { models?: Array<{ name: string }> };
      ollamaModels = (data.models || []).map((m) => m.name);
    }
  } catch {
    // not running
  }

  const msPlaywrightDir = path.join(os.homedir(), '.cache', 'ms-playwright');
  let msBrowsers: string[] = [];
  try {
    msBrowsers = fs
      .readdirSync(msPlaywrightDir)
      .filter((d) => /^(chromium|firefox|webkit)-/.test(d));
  } catch {
    // ignore
  }

  return [
    {
      id: 'playwright-cli',
      name: 'Playwright CLI',
      category: 'Browser Automation',
      installed: cli.installed,
      version: cli.version,
      details: cli.installed
        ? `${cli.commands.length} CLI commands discovered (${cli.binaryPath})`
        : 'Not found in PATH',
      installHint: 'npm install -g @playwright/cli@latest',
    },
    {
      id: 'playwright-test',
      name: 'Playwright Test & Core',
      category: 'Automated Testing',
      installed: playwrightVersion !== 'unknown',
      version: playwrightVersion,
      details: `Bundled browsers: ${msBrowsers.length ? msBrowsers.join(', ') : 'Using system Chrome/Firefox'}`,
      installHint: 'npx playwright install',
    },
    {
      id: 'browsers',
      name: 'System Browsers (Chrome / Firefox)',
      category: 'Browser Engines',
      installed: Boolean(chromePath || firefoxPath || msBrowsers.length),
      details: [
        chromePath ? `Chrome: ${chromePath}` : null,
        firefoxPath ? `Firefox: ${firefoxPath}` : null,
        msBrowsers.length ? `Playwright cache: ${msBrowsers.join(', ')}` : null,
      ]
        .filter(Boolean)
        .join(' | ') || 'No browsers detected',
      installHint: 'playwright-cli install-browser chromium',
    },
    {
      id: 'lighthouse',
      name: 'Google Lighthouse',
      category: 'Performance',
      installed: lighthouseVersion !== 'unknown',
      version: lighthouseVersion,
      details: 'Integrated via npm package for Core Web Vitals & audits',
    },
    {
      id: 'axe-core',
      name: 'axe-core Accessibility Engine',
      category: 'Accessibility',
      installed: axeVersion !== 'unknown',
      version: axeVersion,
      details: 'Integrated via @axe-core/playwright for WCAG audits',
    },
    {
      id: 'owasp-zap',
      name: 'OWASP ZAP',
      category: 'Security Testing',
      installed: Boolean(zapPath),
      details: zapPath
        ? `Available at ${zapPath}`
        : 'Not installed. Built-in passive header/cookie/CORS/npm-audit scanner active.',
      installHint: 'sudo apt install zaproxy  # or run ZAP daemon via Docker',
    },
    {
      id: 'k6',
      name: 'Grafana k6',
      category: 'Load Testing',
      installed: Boolean(k6Path),
      details: k6Path
        ? `Available at ${k6Path}`
        : 'Not installed. Built-in conservative Node HTTP load runner available for localhost.',
      installHint: 'sudo snap install k6  # or install k6 deb package from grafana/k6',
    },
    {
      id: 'ollama',
      name: 'Local Ollama AI',
      category: 'AI Bug Fixer',
      installed: Boolean(ollamaPath || ollamaRunning),
      details: ollamaRunning
        ? `Running at ${settings.ollamaUrl} (${ollamaModels.length} models: ${ollamaModels.join(', ') || 'none pulled'})`
        : ollamaPath
        ? `Binary installed (${ollamaPath}) but server not running on ${settings.ollamaUrl}`
        : 'Not installed. Rule-based AST/pattern diagnostics & Antigravity prompt generation active.',
      installHint: 'curl -fsSL https://ollama.com/install.sh | sh && ollama pull qwen2.5-coder:7b',
    },
    {
      id: 'node-git',
      name: 'Node.js / npm / Git',
      category: 'Runtime',
      installed: Boolean(nodePath && npmPath && gitPath),
      version: process.version,
      details: `Node ${process.version} | Git: ${gitPath || 'missing'}`,
    },
    {
      id: 'eslint',
      name: 'ESLint Static Analyzer',
      category: 'Static Analysis',
      installed: Boolean(eslintPath),
      details: eslintPath ? `Global binary at ${eslintPath}` : 'Runs project-local npx eslint when present in project devDependencies.',
      installHint: 'npm install -g eslint',
    },
    {
      id: 'vitest',
      name: 'Vitest Unit Runner',
      category: 'Unit Testing',
      installed: Boolean(vitestPath),
      details: vitestPath ? `Global binary at ${vitestPath}` : 'Runs project-local npx vitest when present in project dependencies.',
      installHint: 'npm install -D vitest',
    },
    {
      id: 'appium',
      name: 'Appium Mobile Automation',
      category: 'Mobile Testing',
      installed: Boolean(appiumPath),
      details: appiumPath
        ? `Available at ${appiumPath}${adbPath ? ` (adb: ${adbPath})` : ''}`
        : `Not installed${adbPath ? ` (adb available at ${adbPath})` : ''}. React Native / Expo projects are recognized and marked for native testing.`,
      installHint: 'npm install -g appium && appium driver install uiautomator2',
    },
    {
      id: 'notify-send',
      name: 'Linux Desktop Notifications',
      category: 'Notifications',
      installed: Boolean(notifyPath),
      details: notifyPath ? `Available at ${notifyPath}` : 'libnotify-bin not found',
    },
  ];
}
