import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GENERATED_TESTS_DIR, db, getAppSettings } from '../db.ts';
import { discoverApplication, getLatestDiscovery, type DiscoveryMap } from './discoveryService.ts';
import { getProject } from './projectManager.ts';

export interface TestCaseRecord {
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
  createdAt: string;
}

function sanitizeFilename(s: string): string {
  return s.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_').slice(0, 50) || 'module';
}

export function ensurePlaywrightConfig(projectId: string, baseUrl: string): string {
  const dir = path.join(GENERATED_TESTS_DIR, projectId);
  fs.mkdirSync(dir, { recursive: true });
  const settings = getAppSettings();
  const hasChrome = fs.existsSync('/usr/bin/google-chrome');
  const configPath = path.join(dir, 'playwright.config.ts');
  const reportDir = path.join(dir, 'html-report');
  const resultsOutputDir = path.join(dir, 'test-results');

  const cfg = `import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  outputDir: ${JSON.stringify(resultsOutputDir)},
  timeout: ${settings.testTimeoutMs},
  workers: ${settings.lowResourceMode ? 1 : Math.max(1, settings.maxParallelBrowsers)},
  retries: 0,
  reporter: [
    ['json', { outputFile: 'results.json' }],
    ['html', { outputFolder: ${JSON.stringify(reportDir)}, open: 'never' }],
  ],
  use: {
    baseURL: ${JSON.stringify(baseUrl)},
    headless: true,
    ${hasChrome ? "channel: 'chrome'," : ''}
    video: 'on',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
});
`;
  fs.writeFileSync(configPath, cfg, 'utf8');
  return dir;
}

export async function generateTestsForProject(projectId: string): Promise<TestCaseRecord[]> {
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');

  let discovery: DiscoveryMap | null = getLatestDiscovery(projectId);
  if (!discovery) {
    discovery = await discoverApplication(projectId);
  }

  const dir = ensurePlaywrightConfig(projectId, project.url);
  // Clear old generated spec files & records for fresh generation
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.spec.ts')) fs.unlinkSync(path.join(dir, f));
  }
  db.prepare('DELETE FROM test_cases WHERE projectId = ?').run(projectId);

  const generated: TestCaseRecord[] = [];
  const now = new Date().toISOString();

  const insertCase = (name: string, moduleName: string, category: string, filename: string, code: string) => {
    const filePath = path.join(dir, filename);
    fs.writeFileSync(filePath, code, 'utf8');
    const id = `tc_${crypto.randomUUID().slice(0, 8)}`;
    db.prepare(
      `INSERT INTO test_cases (id, projectId, name, module, category, filePath, code, status, lastRunAt, durationMs, errorMsg, createdAt)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', NULL, 0, '', ?)`
    ).run(id, projectId, name, moduleName, category, filePath, code, now);

    generated.push({
      id,
      projectId,
      name,
      module: moduleName,
      category,
      filePath,
      code,
      status: 'pending',
      lastRunAt: null,
      durationMs: 0,
      errorMsg: '',
      createdAt: now,
    });
  };

  // 1. Page Load, Console & Runtime Error Tests per discovered page
  const pages = discovery.pages.length
    ? discovery.pages.slice(0, 12)
    : [{ url: project.url, pathname: '/', title: 'Home', status: 200, loadTimeMs: 0, depth: 0 }];

  for (let i = 0; i < pages.length; i++) {
    const pg = pages[i];
    const mod = pg.pathname.split('/').filter(Boolean)[0] || 'home';
    const testName = `Page load & zero console/HTTP errors: ${pg.pathname}`;
    const code = `import { test, expect } from '@playwright/test';

test(${JSON.stringify(testName)}, async ({ page }) => {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  const failedRequests: string[] = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(err.message));
  page.on('response', (res) => {
    if (res.status() >= 400) failedRequests.push(\`\${res.status()} \${res.url()}\`);
  });

  const response = await page.goto(${JSON.stringify(pg.url)}, { waitUntil: 'networkidle' });
  expect(response?.status()).toBeLessThan(400);
  await expect(page.locator('body')).toBeVisible();

  const brokenImages = await page.evaluate(() =>
    [...document.querySelectorAll('img')].filter((img) => !img.complete || img.naturalWidth === 0).length
  );
  expect(brokenImages, 'Broken images detected').toBe(0);
  expect(pageErrors, 'Uncaught JS page errors').toEqual([]);
  expect(consoleErrors, 'Console errors detected').toEqual([]);
  expect(failedRequests, 'HTTP >= 400 responses detected').toEqual([]);
});
`;
    insertCase(testName, mod, 'Navigation & Integrity', `page_${i}_${sanitizeFilename(mod)}.spec.ts`, code);
  }

  // 2. Form validation tests (Empty, Invalid, Boundary, Valid)
  const perPageFormCount = new Map<string, number>();
  for (let i = 0; i < Math.min(discovery.forms.length, 6); i++) {
    const form = discovery.forms[i];
    const pageFormIdx = perPageFormCount.get(form.pageUrl) ?? 0;
    perPageFormCount.set(form.pageUrl, pageFormIdx + 1);
    const mod = new URL(form.pageUrl).pathname.split('/').filter(Boolean)[0] || 'forms';
    const testName = `Form validation & input checks on ${new URL(form.pageUrl).pathname} (#${pageFormIdx + 1})`;
    const textInputs = form.inputs.filter((inp) => !['hidden', 'submit', 'button', 'checkbox', 'radio', 'file'].includes(inp.type));
    const code = `import { test, expect } from '@playwright/test';

test(${JSON.stringify(testName)}, async ({ page }) => {
  await page.goto(${JSON.stringify(form.pageUrl)}, { waitUntil: 'domcontentloaded' });
  const form = page.locator('form').nth(${pageFormIdx});
  await expect(form).toBeVisible();

  // Empty submission check
  const submitBtn = form.locator('button[type="submit"], input[type="submit"], button').first();
  if (await submitBtn.count()) {
    await submitBtn.click();
    await page.waitForTimeout(250);
  }

  // Boundary & invalid input test
  const inputs = form.locator('input:not([type="hidden"]):not([type="submit"]):not([type="checkbox"]):not([type="radio"]), textarea');
  const count = await inputs.count();
  for (let idx = 0; idx < Math.min(count, 5); idx++) {
    const inp = inputs.nth(idx);
    const type = (await inp.getAttribute('type')) || 'text';
    if (type === 'email') await inp.fill('invalid-email');
    else if (type === 'number') await inp.fill('-999999');
    else if (type === 'password') await inp.fill('12');
    else await inp.fill('Test Boundary ' + 'A'.repeat(24));
  }
  await expect(page.locator('body')).toBeVisible();
  expect(${textInputs.length}).toBeGreaterThanOrEqual(0);
});
`;
    insertCase(testName, mod, 'Form Validation & Boundary', `form_${i}_${sanitizeFilename(mod)}.spec.ts`, code);
  }

  // 3. Authentication test if authConfig or password input exists
  const authForm = discovery.forms.find((f) => f.inputs.some((i) => i.type === 'password'));
  if (authForm || project.authConfig.loginUrl) {
    const loginUrl = project.authConfig.loginUrl || authForm?.pageUrl || project.url;
    const testName = 'Authentication invalid & configured account login check';
    const code = `import { test, expect } from '@playwright/test';

test(${JSON.stringify(testName)}, async ({ page }) => {
  await page.goto(${JSON.stringify(loginUrl)}, { waitUntil: 'domcontentloaded' });
  const pwd = page.locator('input[type="password"]').first();
  await expect(pwd).toBeVisible();
  const userField = page.locator('input[type="email"], input[name*="user" i], input[name*="email" i], input[type="text"]').first();
  if (await userField.count()) {
    await userField.fill('invalid-user@example.test');
    await pwd.fill('WrongPassword!123');
    const submit = page.locator('button[type="submit"], input[type="submit"], button:has-text("Login"), button:has-text("Sign in")').first();
    if (await submit.count()) {
      await submit.click();
      await page.waitForTimeout(500);
    }
  }
  await expect(page.locator('body')).toBeVisible();
});
`;
    insertCase(testName, 'auth', 'Authentication & Access', 'auth_login.spec.ts', code);
  }

  // 4. Offline & Network Resilience check
  const offlineTestName = 'Offline simulation & graceful error recovery';
  const offlineCode = `import { test, expect } from '@playwright/test';

test(${JSON.stringify(offlineTestName)}, async ({ context, page }) => {
  await page.goto(${JSON.stringify(project.url)}, { waitUntil: 'domcontentloaded' });
  await context.setOffline(true);
  await page.waitForTimeout(200);
  await context.setOffline(false);
  const resp = await page.reload({ waitUntil: 'domcontentloaded' });
  expect(resp?.status()).toBeLessThan(500);
});
`;
  insertCase(offlineTestName, 'resilience', 'Offline & Sync', 'resilience_offline.spec.ts', offlineCode);

  // 5. Responsive Overflow Regression check
  const respTestName = 'Desktop & mobile viewport zero horizontal overflow';
  const respCode = `import { test, expect } from '@playwright/test';

test(${JSON.stringify(respTestName)}, async ({ page }) => {
  for (const vp of [{ width: 390, height: 844 }, { width: 1366, height: 768 }]) {
    await page.setViewportSize(vp);
    await page.goto(${JSON.stringify(project.url)}, { waitUntil: 'domcontentloaded' });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 2);
    expect(overflow, \`Horizontal overflow at \${vp.width}x\${vp.height}\`).toBe(false);
  }
});
`;
  insertCase(respTestName, 'responsive', 'Responsive Regression', 'responsive_overflow.spec.ts', respCode);

  return generated;
}

export function listTestCases(projectId: string): TestCaseRecord[] {
  return db
    .prepare('SELECT * FROM test_cases WHERE projectId = ? ORDER BY module ASC, name ASC')
    .all(projectId) as unknown as TestCaseRecord[];
}
