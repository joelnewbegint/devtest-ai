import crypto from 'node:crypto';
import path from 'node:path';
import { SCREENSHOTS_DIR, db, safeJsonParse } from '../db.ts';
import { launchPlaywrightBrowser } from './browserLauncher.ts';
import { getProject } from './projectManager.ts';

export const RESPONSIVE_VIEWPORTS = [
  { id: 'small-mobile', label: 'Small Mobile', width: 320, height: 568, isMobile: true },
  { id: 'android-mobile', label: 'Android Mobile', width: 360, height: 800, isMobile: true },
  { id: 'iphone', label: 'iPhone', width: 390, height: 844, isMobile: true },
  { id: 'tablet', label: 'Tablet', width: 768, height: 1024, isMobile: true },
  { id: 'laptop', label: 'Laptop', width: 1366, height: 768, isMobile: false },
  { id: 'desktop', label: 'Desktop', width: 1440, height: 900, isMobile: false },
  { id: 'large-desktop', label: 'Large Desktop', width: 1920, height: 1080, isMobile: false },
];

export interface ViewportTestResult {
  id: string;
  label: string;
  width: number;
  height: number;
  horizontalOverflowPx: number;
  clippedElementsCount: number;
  overlappingControlsCount: number;
  tinyTouchTargetsCount: number;
  issues: string[];
  screenshotUrl: string;
}

export interface ResponsiveRunRecord {
  id: string;
  projectId: string;
  url: string;
  results: ViewportTestResult[];
  issuesCount: number;
  createdAt: string;
}

export async function runResponsiveTest(projectId: string, targetUrl?: string): Promise<ResponsiveRunRecord> {
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');
  const url = targetUrl || project.url;

  const browser = await launchPlaywrightBrowser('chromium', true);
  const results: ViewportTestResult[] = [];
  let totalIssues = 0;

  try {
    for (const vp of RESPONSIVE_VIEWPORTS) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        isMobile: vp.isMobile,
      });
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'networkidle', timeout: 20000 }).catch(async () => {
        await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
      });

      const audit = await page.evaluate(() => {
        const overflowPx = Math.max(0, document.documentElement.scrollWidth - window.innerWidth);
        const clipped: string[] = [];
        const tinyTargets: string[] = [];
        const rects: Array<{ label: string; left: number; top: number; right: number; bottom: number }> = [];

        const els = [...document.querySelectorAll('a, button, input, select, textarea, h1, h2, p, img, div')];
        for (const el of els.slice(0, 150)) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          if (r.right > window.innerWidth + 3) {
            clipped.push(`${el.tagName.toLowerCase()} extends ${Math.round(r.right - window.innerWidth)}px past right edge`);
          }
          if (/^(A|BUTTON|INPUT|SELECT)$/.test(el.tagName)) {
            if (r.width < 24 || r.height < 24) {
              tinyTargets.push(`${el.tagName.toLowerCase()} (${Math.round(r.width)}x${Math.round(r.height)}px)`);
            }
            rects.push({
              label: (el.textContent || el.tagName).trim().slice(0, 25),
              left: r.left,
              top: r.top,
              right: r.right,
              bottom: r.bottom,
            });
          }
        }

        const overlaps: string[] = [];
        for (let i = 0; i < rects.length; i++) {
          for (let j = i + 1; j < rects.length; j++) {
            const a = rects[i];
            const b = rects[j];
            const xOverlap = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const yOverlap = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            if (xOverlap > 6 && yOverlap > 6) {
              overlaps.push(`"${a.label}" overlaps "${b.label}"`);
            }
          }
        }

        return {
          overflowPx,
          clipped: [...new Set(clipped)].slice(0, 6),
          overlaps: [...new Set(overlaps)].slice(0, 6),
          tinyTargets: [...new Set(tinyTargets)].slice(0, 6),
        };
      });

      const shotFile = `resp-${vp.id}-${Date.now()}.png`;
      await page.screenshot({ path: path.join(SCREENSHOTS_DIR, shotFile), fullPage: false });

      const issues: string[] = [];
      if (audit.overflowPx > 2) issues.push(`Horizontal overflow: ${audit.overflowPx}px`);
      for (const c of audit.clipped) issues.push(`Clipped/overflowing element: ${c}`);
      for (const o of audit.overlaps) issues.push(`Overlapping controls: ${o}`);
      if (vp.isMobile && audit.tinyTargets.length > 0) {
        issues.push(`Small mobile touch targets (<24px): ${audit.tinyTargets.join(', ')}`);
      }
      totalIssues += issues.length;

      results.push({
        id: vp.id,
        label: vp.label,
        width: vp.width,
        height: vp.height,
        horizontalOverflowPx: audit.overflowPx,
        clippedElementsCount: audit.clipped.length,
        overlappingControlsCount: audit.overlaps.length,
        tinyTouchTargetsCount: audit.tinyTargets.length,
        issues,
        screenshotUrl: `/artifacts/screenshots/${shotFile}`,
      });

      await context.close();
    }
  } finally {
    await browser.close();
  }

  const id = `resp_${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO responsive_runs (id, projectId, url, resultsJson, issuesCount, createdAt) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, projectId, url, JSON.stringify(results), totalIssues, createdAt);

  return { id, projectId, url, results, issuesCount: totalIssues, createdAt };
}

export function listResponsiveRuns(projectId: string): ResponsiveRunRecord[] {
  const rows = db
    .prepare('SELECT * FROM responsive_runs WHERE projectId = ? ORDER BY createdAt DESC LIMIT 20')
    .all(projectId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
    url: r.url as string,
    results: safeJsonParse(r.resultsJson as string, []),
    issuesCount: Number(r.issuesCount || 0),
    createdAt: r.createdAt as string,
  }));
}
