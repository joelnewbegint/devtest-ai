import crypto from 'node:crypto';
import AxeBuilder from '@axe-core/playwright';
import { db, safeJsonParse } from '../db.ts';
import { launchPlaywrightBrowser } from './browserLauncher.ts';
import { getProject } from './projectManager.ts';

export interface AccessibilityViolation {
  id: string;
  impact: string;
  description: string;
  help: string;
  helpUrl: string;
  tags: string[];
  nodes: Array<{ target: string[]; html: string; failureSummary: string }>;
}

export interface AccessibilityRunRecord {
  id: string;
  projectId: string;
  url: string;
  engine: string;
  score: number;
  violations: AccessibilityViolation[];
  passesCount: number;
  incompleteCount: number;
  createdAt: string;
}

export async function runAccessibilityTest(
  projectId: string,
  targetUrl?: string
): Promise<AccessibilityRunRecord> {
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');
  const url = targetUrl || project.url;

  const browser = await launchPlaywrightBrowser('chromium', true);
  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await context.newPage();
    await page.goto(url, { waitUntil: 'networkidle', timeout: 20000 }).catch(async () => {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 15000 });
    });

    const results = await new AxeBuilder({ page }).analyze();
    await context.close();

    const violations: AccessibilityViolation[] = results.violations.map((v) => ({
      id: v.id,
      impact: v.impact || 'moderate',
      description: v.description,
      help: v.help,
      helpUrl: v.helpUrl,
      tags: v.tags,
      nodes: v.nodes.slice(0, 10).map((n) => ({
        target: n.target.map(String),
        html: n.html.slice(0, 240),
        failureSummary: n.failureSummary || '',
      })),
    }));

    const penalty = violations.reduce((acc, v) => {
      if (v.impact === 'critical') return acc + 20;
      if (v.impact === 'serious') return acc + 12;
      if (v.impact === 'moderate') return acc + 6;
      return acc + 3;
    }, 0);
    const score = Math.max(0, 100 - penalty);

    const id = `a11y_${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = new Date().toISOString();

    db.prepare(
      `INSERT INTO accessibility_runs (id, projectId, url, engine, score, violationsJson, passesCount, incompleteCount, createdAt)
       VALUES (?, ?, ?, 'axe-core', ?, ?, ?, ?, ?)`
    ).run(
      id,
      projectId,
      url,
      score,
      JSON.stringify(violations),
      results.passes.length,
      results.incomplete.length,
      createdAt
    );

    return {
      id,
      projectId,
      url,
      engine: 'axe-core',
      score,
      violations,
      passesCount: results.passes.length,
      incompleteCount: results.incomplete.length,
      createdAt,
    };
  } finally {
    await browser.close();
  }
}

export function listAccessibilityRuns(projectId: string): AccessibilityRunRecord[] {
  const rows = db
    .prepare('SELECT * FROM accessibility_runs WHERE projectId = ? ORDER BY createdAt DESC LIMIT 20')
    .all(projectId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
    url: r.url as string,
    engine: r.engine as string,
    score: Number(r.score || 0),
    violations: safeJsonParse(r.violationsJson as string, []),
    passesCount: Number(r.passesCount || 0),
    incompleteCount: Number(r.incompleteCount || 0),
    createdAt: r.createdAt as string,
  }));
}
