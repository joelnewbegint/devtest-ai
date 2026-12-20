import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server as SocketServer } from 'socket.io';
import { SCREENSHOTS_DIR, TRACES_DIR, db, safeJsonParse } from '../db.ts';
import { launchPlaywrightBrowser } from './browserLauncher.ts';
import { discoverApplication, getLatestDiscovery } from './discoveryService.ts';
import { getProject, type ProjectRecord } from './projectManager.ts';

export type BugSeverity = 'Critical' | 'High' | 'Medium' | 'Low';

export interface BugRecord {
  id: string;
  projectId: string;
  runId: string | null;
  bugCode: string;
  title: string;
  severity: BugSeverity;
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

let ioRef: SocketServer | null = null;
export function setBugDetectorSocket(io: SocketServer) {
  ioRef = io;
}

function nextBugCode(projectId: string): string {
  const row = db
    .prepare('SELECT COUNT(*) as cnt FROM bugs WHERE projectId = ?')
    .get(projectId) as { cnt: number };
  return `BUG-${String((row?.cnt || 0) + 1).padStart(3, '0')}`;
}

function findLikelySourceFile(project: ProjectRecord, keywords: string[]): string {
  if (!project.directory || !fs.existsSync(project.directory)) return '';
  let bestFile = '';
  let bestScore = 0;

  const walk = (dir: string, depth = 0) => {
    if (depth > 4) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (['node_modules', '.git', 'dist', 'build', '.next'].includes(ent.name)) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(full, depth + 1);
      else if (/\.(ts|tsx|js|jsx|py|php|html|css)$/.test(ent.name)) {
        try {
          const text = fs.readFileSync(full, 'utf8').toLowerCase();
          let score = 0;
          for (const kw of keywords) {
            if (kw && text.includes(kw.toLowerCase())) score++;
          }
          if (score > bestScore) {
            bestScore = score;
            bestFile = full;
          }
        } catch {
          // ignore
        }
      }
    }
  };
  walk(project.directory);
  return bestFile;
}

function upsertBug(
  project: ProjectRecord,
  data: Omit<BugRecord, 'id' | 'projectId' | 'bugCode' | 'createdAt' | 'updatedAt' | 'status'>
): BugRecord {
  const existing = db
    .prepare('SELECT * FROM bugs WHERE projectId = ? AND title = ? AND url = ?')
    .get(project.id, data.title, data.url) as Record<string, unknown> | undefined;

  const now = new Date().toISOString();
  if (existing) {
    db.prepare(
      `UPDATE bugs SET severity = ?, reproStepsJson = ?, actualResult = ?, consoleErrorsJson = ?, networkEvidenceJson = ?,
       screenshotPath = CASE WHEN ? != '' THEN ? ELSE screenshotPath END,
       tracePath = CASE WHEN ? != '' THEN ? ELSE tracePath END,
       possibleRootCause = ?, suggestedFix = ?, affectedFile = ?, updatedAt = ?
       WHERE id = ?`
    ).run(
      data.severity,
      JSON.stringify(data.reproSteps),
      data.actualResult,
      JSON.stringify(data.consoleErrors),
      JSON.stringify(data.networkEvidence),
      data.screenshotPath,
      data.screenshotPath,
      data.tracePath,
      data.tracePath,
      data.possibleRootCause,
      data.suggestedFix,
      data.affectedFile,
      now,
      existing.id as string
    );
    return getBugById(existing.id as string)!;
  }

  const id = `bug_${crypto.randomUUID().slice(0, 8)}`;
  const bugCode = nextBugCode(project.id);
  db.prepare(
    `INSERT INTO bugs (id, projectId, runId, bugCode, title, severity, module, url, reproStepsJson, expectedResult, actualResult,
      consoleErrorsJson, networkEvidenceJson, screenshotPath, tracePath, possibleRootCause, suggestedFix, affectedFile, status, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)`
  ).run(
    id,
    project.id,
    data.runId,
    bugCode,
    data.title,
    data.severity,
    data.module,
    data.url,
    JSON.stringify(data.reproSteps),
    data.expectedResult,
    data.actualResult,
    JSON.stringify(data.consoleErrors),
    JSON.stringify(data.networkEvidence),
    data.screenshotPath,
    data.tracePath,
    data.possibleRootCause,
    data.suggestedFix,
    data.affectedFile,
    now,
    now
  );

  const rec = getBugById(id)!;
  ioRef?.emit('bug:detected', rec);
  return rec;
}

export async function detectBugsForProject(projectId: string, targetUrl?: string): Promise<BugRecord[]> {
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');

  let discovery = getLatestDiscovery(projectId);
  if (!discovery && !targetUrl) {
    discovery = await discoverApplication(projectId);
  }

  const urlsToScan = targetUrl
    ? [targetUrl]
    : discovery?.pages.slice(0, 12).map((p) => p.url) || [project.url];

  const detected: BugRecord[] = [];
  const browser = await launchPlaywrightBrowser(project.settings.browser || 'chromium', true);

  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    await context.tracing.start({ screenshots: true, snapshots: true });
    const page = await context.newPage();

    for (const url of urlsToScan) {
      const mod = new URL(url).pathname.split('/').filter(Boolean)[0] || 'home';
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      const failedNetwork: Array<{ method: string; url: string; status: number }> = [];

      const onConsole = (msg: { type: () => string; text: () => string }) => {
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      };
      const onPageError = (err: Error) => pageErrors.push(err.message);
      const onResponse = (res: { status: () => number; url: () => string; request: () => { method: () => string } }) => {
        if (res.status() >= 400) {
          failedNetwork.push({ method: res.request().method(), url: res.url(), status: res.status() });
        }
      };

      page.on('console', onConsole);
      page.on('pageerror', onPageError);
      page.on('response', onResponse);

      const started = Date.now();
      let mainStatus = 0;
      try {
        const resp = await page.goto(url, { waitUntil: 'networkidle', timeout: 15000 });
        mainStatus = resp?.status() ?? 0;
      } catch (err) {
        const shotFile = `bug-nav-${Date.now()}.png`;
        await page.screenshot({ path: path.join(SCREENSHOTS_DIR, shotFile) }).catch(() => {});
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `Page unreachable or timed out: ${new URL(url).pathname}`,
            severity: 'Critical',
            module: mod,
            url,
            reproSteps: [`Navigate to ${url}`, 'Wait for network idle'],
            expectedResult: 'Page loads with HTTP 2xx/3xx response',
            actualResult: `Navigation failed: ${String(err)}`,
            consoleErrors,
            networkEvidence: failedNetwork,
            screenshotPath: `/artifacts/screenshots/${shotFile}`,
            tracePath: '',
            possibleRootCause: 'Server crashed, wrong port/URL, or blocking synchronous script.',
            suggestedFix: 'Verify backend/frontend server is running and route handler returns a valid response.',
            affectedFile: findLikelySourceFile(project, [new URL(url).pathname]),
          })
        );
        page.off('console', onConsole);
        page.off('pageerror', onPageError);
        page.off('response', onResponse);
        continue;
      }
      const loadTimeMs = Date.now() - started;

      // Capture page screenshot for evidence
      const shotFile = `bug-scan-${mod}-${Date.now()}.png`;
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, shotFile), fullPage: false }).catch(() => {});
      const shotUrl = `/artifacts/screenshots/${shotFile}`;

      // 1. HTTP >= 400 on page navigation
      if (mainStatus >= 400) {
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `HTTP ${mainStatus} error on route ${new URL(url).pathname}`,
            severity: mainStatus >= 500 ? 'Critical' : 'High',
            module: mod,
            url,
            reproSteps: [`Open ${url}`],
            expectedResult: 'HTTP 200 OK',
            actualResult: `Returned HTTP ${mainStatus}`,
            consoleErrors,
            networkEvidence: failedNetwork,
            screenshotPath: shotUrl,
            tracePath: '',
            possibleRootCause: 'Missing route handler or unhandled server exception.',
            suggestedFix: 'Register route or fix server exception handler.',
            affectedFile: findLikelySourceFile(project, [new URL(url).pathname]),
          })
        );
      }

      // 2. Uncaught JS exceptions
      if (pageErrors.length > 0) {
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `Uncaught JavaScript exception: ${pageErrors[0].slice(0, 80)}`,
            severity: 'Critical',
            module: mod,
            url,
            reproSteps: [`Navigate to ${url}`, 'Observe browser pageerror events'],
            expectedResult: 'Zero uncaught runtime JavaScript errors',
            actualResult: pageErrors.join(' | '),
            consoleErrors,
            networkEvidence: failedNetwork,
            screenshotPath: shotUrl,
            tracePath: '',
            possibleRootCause: 'Null/undefined property access or unhandled runtime error in client script.',
            suggestedFix: 'Add null checks / fix broken variable reference in component or script.',
            affectedFile: findLikelySourceFile(project, [pageErrors[0].split(' ')[0], new URL(url).pathname]),
          })
        );
      }

      // 3. API / Subresource HTTP >= 400 errors
      const apiFailures = failedNetwork.filter((r) => r.status >= 400 && r.url !== url);
      if (apiFailures.length > 0) {
        const first = apiFailures[0];
        let apiPath = first.url;
        try {
          apiPath = new URL(first.url).pathname;
        } catch {
          // ignore
        }
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `Failed ${first.method} request (${first.status}) to ${apiPath}`,
            severity: first.status >= 500 ? 'Critical' : 'High',
            module: mod,
            url,
            reproSteps: [`Open ${url}`, `Wait for ${first.method} ${apiPath} request`],
            expectedResult: 'API / asset request responds with HTTP 2xx',
            actualResult: `${first.method} ${first.url} returned HTTP ${first.status}`,
            consoleErrors,
            networkEvidence: apiFailures,
            screenshotPath: shotUrl,
            tracePath: '',
            possibleRootCause: `Backend endpoint ${apiPath} is missing, throwing an exception, or called with wrong URL.`,
            suggestedFix: `Implement or fix endpoint ${apiPath} and verify client fetch path.`,
            affectedFile: findLikelySourceFile(project, [apiPath, 'api']),
          })
        );
      }

      // 4. Console errors (excluding already captured network noise if standalone)
      if (consoleErrors.length > 0 && apiFailures.length === 0 && pageErrors.length === 0) {
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `Console error on ${new URL(url).pathname}: ${consoleErrors[0].slice(0, 70)}`,
            severity: 'Medium',
            module: mod,
            url,
            reproSteps: [`Navigate to ${url}`, 'Open DevTools Console'],
            expectedResult: 'Clean browser console without errors',
            actualResult: consoleErrors.join(' | '),
            consoleErrors,
            networkEvidence: failedNetwork,
            screenshotPath: shotUrl,
            tracePath: '',
            possibleRootCause: 'Runtime error logged to console or failed asset/script execution.',
            suggestedFix: 'Inspect console stack trace and resolve failing expression.',
            affectedFile: findLikelySourceFile(project, [new URL(url).pathname]),
          })
        );
      }

      // 5. DOM checks: broken images, horizontal overflow, missing alt/labels, non-working buttons
      const domAudit = await page.evaluate(() => {
        const brokenImages = [...document.querySelectorAll('img')]
          .filter((img) => !img.complete || img.naturalWidth === 0)
          .map((img) => img.getAttribute('src') || 'unnamed-img');

        const missingAlt = [...document.querySelectorAll('img')]
          .filter((img) => !img.hasAttribute('alt'))
          .map((img) => img.getAttribute('src') || 'img');

        const unlabeledInputs = [...document.querySelectorAll('input, select, textarea')]
          .filter((el) => {
            const inp = el as HTMLInputElement;
            if (['hidden', 'submit', 'button'].includes(inp.type)) return false;
            const hasAria = inp.getAttribute('aria-label') || inp.getAttribute('aria-labelledby');
            const hasLabel = inp.id ? document.querySelector(`label[for="${CSS.escape(inp.id)}"]`) : inp.closest('label');
            return !hasAria && !hasLabel;
          })
          .map((el) => (el as HTMLInputElement).name || (el as HTMLInputElement).id || el.tagName);

        const overflow = document.documentElement.scrollWidth > window.innerWidth + 2;
        const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);

        const deadLinks = [...document.querySelectorAll('a')]
          .filter((a) => {
            const href = a.getAttribute('href');
            return href === '#' || href === '' || href === 'javascript:void(0)';
          })
          .map((a) => (a.textContent || '').trim() || 'empty-link');

        return { brokenImages, missingAlt, unlabeledInputs, overflow, overflowPx, deadLinks };
      });

      if (domAudit.brokenImages.length > 0) {
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `Broken image asset(s) on ${new URL(url).pathname}`,
            severity: 'Medium',
            module: mod,
            url,
            reproSteps: [`Open ${url}`, `Inspect <img> tags: ${domAudit.brokenImages.join(', ')}`],
            expectedResult: 'All images load with naturalWidth > 0',
            actualResult: `${domAudit.brokenImages.length} broken image(s): ${domAudit.brokenImages.join(', ')}`,
            consoleErrors,
            networkEvidence: failedNetwork,
            screenshotPath: shotUrl,
            tracePath: '',
            possibleRootCause: 'Image path is invalid or asset file missing from static/public directory.',
            suggestedFix: 'Fix image src path or add missing image asset.',
            affectedFile: findLikelySourceFile(project, [domAudit.brokenImages[0], '<img']),
          })
        );
      }

      if (domAudit.overflow) {
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `Horizontal layout overflow (${domAudit.overflowPx}px) at 1366px width`,
            severity: 'Medium',
            module: mod,
            url,
            reproSteps: [`Open ${url} at 1366x768`, 'Check document.documentElement.scrollWidth > window.innerWidth'],
            expectedResult: 'Zero horizontal overflow',
            actualResult: `Content overflows viewport by ${domAudit.overflowPx}px`,
            consoleErrors,
            networkEvidence: failedNetwork,
            screenshotPath: shotUrl,
            tracePath: '',
            possibleRootCause: 'Fixed-width container or unclipped wide element exceeding 100% viewport width.',
            suggestedFix: 'Use max-width: 100%, responsive grid/flex wrapping, or overflow-x handling.',
            affectedFile: findLikelySourceFile(project, ['width:', 'overflow', 'style']),
          })
        );
      }

      if (domAudit.unlabeledInputs.length > 0) {
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `Form input(s) missing accessible label on ${new URL(url).pathname}`,
            severity: 'Low',
            module: mod,
            url,
            reproSteps: [`Open ${url}`, `Inspect inputs: ${domAudit.unlabeledInputs.join(', ')}`],
            expectedResult: 'Every form field has an associated <label> or aria-label',
            actualResult: `${domAudit.unlabeledInputs.length} unlabeled input(s): ${domAudit.unlabeledInputs.join(', ')}`,
            consoleErrors,
            networkEvidence: failedNetwork,
            screenshotPath: shotUrl,
            tracePath: '',
            possibleRootCause: 'Input relies only on placeholder without <label for> or aria-label.',
            suggestedFix: 'Add explicit <label for="..."> or aria-label attribute to each input.',
            affectedFile: findLikelySourceFile(project, [domAudit.unlabeledInputs[0], '<input']),
          })
        );
      }

      // 6. Slow page loading check (> 3000ms on local/normal page)
      if (loadTimeMs > 3000) {
        detected.push(
          upsertBug(project, {
            runId: null,
            title: `Slow page load (${loadTimeMs}ms) on ${new URL(url).pathname}`,
            severity: 'Medium',
            module: mod,
            url,
            reproSteps: [`Navigate to ${url}`, 'Measure load time until networkidle'],
            expectedResult: 'Page loads in under 3000ms',
            actualResult: `Page took ${loadTimeMs}ms to reach networkidle`,
            consoleErrors,
            networkEvidence: failedNetwork,
            screenshotPath: shotUrl,
            tracePath: '',
            possibleRootCause: 'Large unoptimized assets, slow synchronous backend query, or blocking scripts.',
            suggestedFix: 'Optimize slow API queries, compress images, and defer non-critical scripts.',
            affectedFile: findLikelySourceFile(project, [new URL(url).pathname]),
          })
        );
      }

      // 7. Interactive non-working button / JS error probe on non-destructive buttons
      const safeButtons = await page.evaluate(() => {
        return [...document.querySelectorAll('button:not([disabled])')]
          .map((b, idx) => ({ idx, text: (b.textContent || '').trim() }))
          .filter((b) => b.text && !/delete|remove|drop|logout|reset|destroy/i.test(b.text))
          .slice(0, 4);
      });

      for (const btn of safeButtons) {
        const beforeErrs = pageErrors.length + consoleErrors.length;
        const beforeText = await page.evaluate(() => document.body.innerText.length);
        const beforeUrl = page.url();
        try {
          await page.locator('button:not([disabled])').nth(btn.idx).click({ timeout: 2500 });
          await page.waitForTimeout(250);
          const afterErrs = pageErrors.length + consoleErrors.length;
          if (afterErrs > beforeErrs) {
            const btnShot = `bug-btn-${Date.now()}.png`;
            await page.screenshot({ path: path.join(SCREENSHOTS_DIR, btnShot) }).catch(() => {});
            detected.push(
              upsertBug(project, {
                runId: null,
                title: `Clicking button "${btn.text}" triggers runtime/console error`,
                severity: 'High',
                module: mod,
                url: beforeUrl,
                reproSteps: [`Open ${beforeUrl}`, `Click button "${btn.text}"`],
                expectedResult: 'Button executes cleanly without JS or network errors',
                actualResult: [...pageErrors, ...consoleErrors].slice(-2).join(' | '),
                consoleErrors: [...consoleErrors],
                networkEvidence: [...failedNetwork],
                screenshotPath: `/artifacts/screenshots/${btnShot}`,
                tracePath: '',
                possibleRootCause: `Click handler for "${btn.text}" throws an exception or calls a broken API.`,
                suggestedFix: `Fix event handler logic associated with "${btn.text}".`,
                affectedFile: findLikelySourceFile(project, [btn.text]),
              })
            );
          } else if (page.url() === beforeUrl && (await page.evaluate(() => document.body.innerText.length)) === beforeText && apiFailures.length === 0) {
            // Check if button appears completely dead when not inside a form with HTML5 validation
            const isSubmit = await page
              .locator('button:not([disabled])')
              .nth(btn.idx)
              .evaluate((el) => (el as HTMLButtonElement).type === 'submit' || Boolean(el.closest('form')))
              .catch(() => false);
            if (!isSubmit && /calculate|compute|check|apply|save|submit|export|add/i.test(btn.text)) {
              detected.push(
                upsertBug(project, {
                  runId: null,
                  title: `Button "${btn.text}" produces no visible state change or network action`,
                  severity: 'High',
                  module: mod,
                  url: beforeUrl,
                  reproSteps: [`Open ${beforeUrl}`, `Click "${btn.text}"`, 'Observe DOM and network activity'],
                  expectedResult: `Button "${btn.text}" updates UI or triggers an API request`,
                  actualResult: 'DOM text, URL, and network requests remained unchanged',
                  consoleErrors: [...consoleErrors],
                  networkEvidence: [...failedNetwork],
                  screenshotPath: shotUrl,
                  tracePath: '',
                  possibleRootCause: `Missing click event listener or broken handler binding for "${btn.text}".`,
                  suggestedFix: `Attach valid click handler / fix ID selector for "${btn.text}".`,
                  affectedFile: findLikelySourceFile(project, [btn.text]),
                })
              );
            }
          }
        } catch {
          // ignore if button navigated or detached
        }
      }

      page.off('console', onConsole);
      page.off('pageerror', onPageError);
      page.off('response', onResponse);
    }

    const traceFile = `bug-detect-${projectId}-${Date.now()}.zip`;
    await context.tracing.stop({ path: path.join(TRACES_DIR, traceFile) });
    const traceUrl = `/artifacts/traces/${traceFile}`;
    for (const b of detected) {
      db.prepare('UPDATE bugs SET tracePath = ? WHERE id = ?').run(traceUrl, b.id);
      b.tracePath = traceUrl;
    }

    await context.close();
  } finally {
    await browser.close();
  }

  return detected;
}

export function listBugs(projectId?: string): BugRecord[] {
  const rows = projectId
    ? (db.prepare('SELECT * FROM bugs WHERE projectId = ? ORDER BY createdAt DESC').all(projectId) as Array<
        Record<string, unknown>
      >)
    : (db.prepare('SELECT * FROM bugs ORDER BY createdAt DESC').all() as Array<Record<string, unknown>>);
  return rows.map(rowToBug);
}

export function getBugById(id: string): BugRecord | null {
  const row = db.prepare('SELECT * FROM bugs WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToBug(row) : null;
}

export function updateBugStatus(id: string, status: BugRecord['status']): BugRecord {
  const now = new Date().toISOString();
  db.prepare('UPDATE bugs SET status = ?, updatedAt = ? WHERE id = ?').run(status, now, id);
  return getBugById(id)!;
}

function rowToBug(row: Record<string, unknown>): BugRecord {
  return {
    id: row.id as string,
    projectId: row.projectId as string,
    runId: (row.runId as string) || null,
    bugCode: row.bugCode as string,
    title: row.title as string,
    severity: row.severity as BugSeverity,
    module: row.module as string,
    url: row.url as string,
    reproSteps: safeJsonParse(row.reproStepsJson as string, []),
    expectedResult: row.expectedResult as string,
    actualResult: row.actualResult as string,
    consoleErrors: safeJsonParse(row.consoleErrorsJson as string, []),
    networkEvidence: safeJsonParse(row.networkEvidenceJson as string, []),
    screenshotPath: (row.screenshotPath as string) || '',
    tracePath: (row.tracePath as string) || '',
    possibleRootCause: (row.possibleRootCause as string) || '',
    suggestedFix: (row.suggestedFix as string) || '',
    affectedFile: (row.affectedFile as string) || '',
    status: row.status as BugRecord['status'],
    createdAt: row.createdAt as string,
    updatedAt: row.updatedAt as string,
  };
}
