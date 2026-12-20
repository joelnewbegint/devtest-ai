import crypto from 'node:crypto';
import fs from 'node:fs';
import * as chromeLauncher from 'chrome-launcher';
import lighthouse from 'lighthouse';
import { db, safeJsonParse } from '../db.ts';
import { launchPlaywrightBrowser } from './browserLauncher.ts';
import { getProject } from './projectManager.ts';

export interface PerformanceRunRecord {
  id: string;
  projectId: string;
  url: string;
  engine: string;
  score: number;
  fcpMs: number;
  lcpMs: number;
  cls: number;
  tbtMs: number;
  speedIndexMs: number;
  requestCount: number;
  totalBytes: number;
  slowApis: Array<{ url: string; durationMs: number; status: number }>;
  largeImages: Array<{ url: string; bytes: number }>;
  renderBlocking: string[];
  suggestions: string[];
  createdAt: string;
}

export async function runPerformanceTest(projectId: string, targetUrl?: string): Promise<PerformanceRunRecord> {
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');
  const url = targetUrl || project.url;

  // 1. Collect detailed network/resource timings with Playwright
  const browser = await launchPlaywrightBrowser('chromium', true);
  const slowApis: Array<{ url: string; durationMs: number; status: number }> = [];
  const largeImages: Array<{ url: string; bytes: number }> = [];
  let requestCount = 0;
  let totalBytes = 0;
  let fallbackFcp = 0;
  let fallbackLcp = 0;
  let fallbackCls = 0;
  let renderBlocking: string[] = [];

  try {
    const context = await browser.newContext();
    const page = await context.newPage();

    const timings = new Map<string, number>();
    page.on('request', (req) => timings.set(req.url(), Date.now()));
    page.on('response', async (resp) => {
      requestCount++;
      const start = timings.get(resp.url()) || Date.now();
      const dur = Date.now() - start;
      const lenHeader = Number(resp.headers()['content-length'] || 0);
      totalBytes += lenHeader;
      if (resp.request().resourceType() === 'xhr' || resp.request().resourceType() === 'fetch' || resp.url().includes('/api/')) {
        if (dur > 250) {
          slowApis.push({ url: resp.url(), durationMs: dur, status: resp.status() });
        }
      }
      if (resp.request().resourceType() === 'image' && lenHeader > 150000) {
        largeImages.push({ url: resp.url(), bytes: lenHeader });
      }
    });

    await page.goto(url, { waitUntil: 'networkidle', timeout: 25000 });
    const metrics = await page.evaluate(() => {
      const paint = performance.getEntriesByType('paint');
      const fcp = paint.find((p) => p.name === 'first-contentful-paint')?.startTime || 0;
      const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      const resources = performance.getEntriesByType('resource') as PerformanceResourceTiming[];
      const blocking = resources
        .filter((r) => (r as unknown as { renderBlockingStatus?: string }).renderBlockingStatus === 'blocking')
        .map((r) => r.name);
      return {
        fcp,
        lcp: nav ? nav.domContentLoadedEventEnd : fcp,
        blocking,
      };
    });

    fallbackFcp = Math.round(metrics.fcp);
    fallbackLcp = Math.round(metrics.lcp);
    renderBlocking = metrics.blocking;
    await context.close();
  } finally {
    await browser.close();
  }

  // 2. Run Google Lighthouse programmatic audit
  let engine = 'Lighthouse + Playwright';
  let score = 0;
  let fcpMs = fallbackFcp;
  let lcpMs = fallbackLcp;
  let cls = fallbackCls;
  let tbtMs = 0;
  let speedIndexMs = 0;
  const suggestions: string[] = [];

  let chrome: chromeLauncher.LaunchedChrome | null = null;
  try {
    const chromePath = fs.existsSync('/usr/bin/google-chrome') ? '/usr/bin/google-chrome' : undefined;
    chrome = await chromeLauncher.launch({
      chromePath,
      chromeFlags: ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage'],
    });
    const runnerResult = await lighthouse(url, {
      port: chrome.port,
      output: 'json',
      onlyCategories: ['performance'],
      logLevel: 'error',
    });

    const lhr = runnerResult?.lhr;
    if (lhr) {
      score = Math.round((lhr.categories.performance?.score || 0) * 100);
      fcpMs = Math.round(lhr.audits['first-contentful-paint']?.numericValue || fallbackFcp);
      lcpMs = Math.round(lhr.audits['largest-contentful-paint']?.numericValue || fallbackLcp);
      cls = Number((lhr.audits['cumulative-layout-shift']?.numericValue || 0).toFixed(3));
      tbtMs = Math.round(lhr.audits['total-blocking-time']?.numericValue || 0);
      speedIndexMs = Math.round(lhr.audits['speed-index']?.numericValue || 0);

      for (const audit of Object.values(lhr.audits)) {
        if (audit.score !== null && audit.score < 0.9 && audit.details && (audit.details as { type?: string }).type === 'opportunity') {
          suggestions.push(`${audit.title}${audit.displayValue ? ` (${audit.displayValue})` : ''}`);
        }
      }
    }
  } catch (err) {
    engine = 'Playwright Performance Fallback';
    score = lcpMs < 1500 ? 92 : lcpMs < 2500 ? 78 : 58;
    suggestions.push(`Lighthouse fallback used (${String(err).slice(0, 120)})`);
  } finally {
    if (chrome) {
      try {
        chrome.kill();
      } catch {
        // ignore
      }
    }
  }

  if (slowApis.length > 0) {
    suggestions.push(`Optimize ${slowApis.length} slow API call(s) (>250ms)`);
  }
  if (largeImages.length > 0) {
    suggestions.push(`Compress or lazy-load ${largeImages.length} large image(s) (>150KB)`);
  }
  if (renderBlocking.length > 0) {
    suggestions.push(`Defer or inline ${renderBlocking.length} render-blocking script/stylesheet resource(s)`);
  }
  if (suggestions.length === 0) {
    suggestions.push('Performance metrics are healthy. Continue monitoring Core Web Vitals on larger datasets.');
  }

  const id = `perf_${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO performance_runs (id, projectId, url, engine, score, fcpMs, lcpMs, cls, tbtMs, speedIndexMs, requestCount, totalBytes, slowApisJson, largeImagesJson, renderBlockingJson, suggestionsJson, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    projectId,
    url,
    engine,
    score,
    fcpMs,
    lcpMs,
    cls,
    tbtMs,
    speedIndexMs,
    requestCount,
    totalBytes,
    JSON.stringify(slowApis),
    JSON.stringify(largeImages),
    JSON.stringify(renderBlocking),
    JSON.stringify(suggestions.slice(0, 10)),
    createdAt
  );

  return {
    id,
    projectId,
    url,
    engine,
    score,
    fcpMs,
    lcpMs,
    cls,
    tbtMs,
    speedIndexMs,
    requestCount,
    totalBytes,
    slowApis,
    largeImages,
    renderBlocking,
    suggestions: suggestions.slice(0, 10),
    createdAt,
  };
}

export function listPerformanceRuns(projectId: string): PerformanceRunRecord[] {
  const rows = db
    .prepare('SELECT * FROM performance_runs WHERE projectId = ? ORDER BY createdAt DESC LIMIT 30')
    .all(projectId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
    url: r.url as string,
    engine: r.engine as string,
    score: Number(r.score || 0),
    fcpMs: Number(r.fcpMs || 0),
    lcpMs: Number(r.lcpMs || 0),
    cls: Number(r.cls || 0),
    tbtMs: Number(r.tbtMs || 0),
    speedIndexMs: Number(r.speedIndexMs || 0),
    requestCount: Number(r.requestCount || 0),
    totalBytes: Number(r.totalBytes || 0),
    slowApis: safeJsonParse(r.slowApisJson as string, []),
    largeImages: safeJsonParse(r.largeImagesJson as string, []),
    renderBlocking: safeJsonParse(r.renderBlockingJson as string, []),
    suggestions: safeJsonParse(r.suggestionsJson as string, []),
    createdAt: r.createdAt as string,
  }));
}
