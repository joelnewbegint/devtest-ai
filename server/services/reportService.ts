import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { REPORTS_DIR, db, safeJsonParse } from '../db.ts';
import { listAccessibilityRuns } from './accessibilityService.ts';
import { listFixes } from './aiFixerService.ts';
import { launchPlaywrightBrowser } from './browserLauncher.ts';
import { listBugs } from './bugDetector.ts';
import { getLatestDiscovery } from './discoveryService.ts';
import { listPerformanceRuns } from './performanceService.ts';
import { getProject } from './projectManager.ts';
import { listSecurityRuns } from './securityService.ts';
import { listTestCases } from './testGenerator.ts';
import { listTestRuns } from './testRunner.ts';

export interface ReportRecord {
  id: string;
  projectId: string;
  runId: string | null;
  title: string;
  format: 'html' | 'pdf' | 'csv' | 'json';
  filePath: string;
  downloadUrl: string;
  summary: Record<string, unknown>;
  createdAt: string;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function buildReportPayload(projectId: string) {
  const project = getProject(projectId, true);
  if (!project) throw new Error('Project not found');
  const runs = listTestRuns(projectId);
  const cases = listTestCases(projectId);
  const bugs = listBugs(projectId);
  const fixes = listFixes(projectId);
  const discovery = getLatestDiscovery(projectId);
  const perf = listPerformanceRuns(projectId)[0] || null;
  const sec = listSecurityRuns(projectId)[0] || null;
  const a11y = listAccessibilityRuns(projectId)[0] || null;

  const latestRun = runs[0] || null;
  const totalTests = cases.length;
  const passedTests = cases.filter((c) => c.status === 'passed').length;
  const failedTests = cases.filter((c) => c.status === 'failed').length;
  const pendingTests = cases.filter((c) => c.status === 'pending').length;

  const severityCounts = {
    Critical: bugs.filter((b) => b.severity === 'Critical').length,
    High: bugs.filter((b) => b.severity === 'High').length,
    Medium: bugs.filter((b) => b.severity === 'Medium').length,
    Low: bugs.filter((b) => b.severity === 'Low').length,
  };

  const moduleBreakdown: Record<string, { total: number; passed: number; failed: number }> = {};
  for (const tc of cases) {
    if (!moduleBreakdown[tc.module]) moduleBreakdown[tc.module] = { total: 0, passed: 0, failed: 0 };
    moduleBreakdown[tc.module].total++;
    if (tc.status === 'passed') moduleBreakdown[tc.module].passed++;
    if (tc.status === 'failed') moduleBreakdown[tc.module].failed++;
  }

  const testedModules = new Set(cases.map((c) => c.module));
  const untestedFunctionality = (discovery?.coverage.modules || []).filter((m) => !testedModules.has(m));

  return {
    generatedAt: new Date().toISOString(),
    environment: {
      os: `${os.type()} ${os.release()}`,
      node: process.version,
      host: os.hostname(),
    },
    project,
    latestRun,
    totals: { totalTests, passedTests, failedTests, pendingTests },
    severityCounts,
    moduleBreakdown,
    bugs,
    appliedFixes: fixes.filter((f) => f.status === 'applied' || f.status === 'verified'),
    remainingIssues: bugs.filter((b) => b.status !== 'verified' && b.status !== 'fixed'),
    performance: perf,
    security: sec,
    accessibility: a11y,
    coverage: discovery?.coverage || null,
    untestedFunctionality,
  };
}

function renderHtml(payload: ReturnType<typeof buildReportPayload>): string {
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>DevTest AI Report — ${escapeHtml(payload.project.name)}</title>
  <style>
    body { font-family: system-ui, -apple-system, sans-serif; color: #0f172a; margin: 32px; line-height: 1.5; }
    h1, h2, h3 { color: #0f172a; }
    .meta { background: #f1f5f9; padding: 16px; border-radius: 8px; margin-bottom: 24px; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 12px; margin-bottom: 24px; }
    .card { border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; background: #fff; }
    .card strong { display: block; font-size: 22px; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 24px; font-size: 13px; }
    th, td { border: 1px solid #cbd5e1; padding: 8px; text-align: left; }
    th { background: #f8fafc; }
    .badge { padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .Critical { background: #fee2e2; color: #991b1b; }
    .High { background: #ffedd5; color: #9a3412; }
    .Medium { background: #fef9c3; color: #854d0e; }
    .Low { background: #e0f2fe; color: #075985; }
  </style>
</head>
<body>
  <h1>DevTest AI — Test Execution & Quality Report</h1>
  <div class="meta">
    <div><strong>Project:</strong> ${escapeHtml(payload.project.name)} (${escapeHtml(payload.project.url)})</div>
    <div><strong>Framework:</strong> ${escapeHtml(payload.project.framework)} | <strong>Generated:</strong> ${escapeHtml(payload.generatedAt)}</div>
    <div><strong>Environment:</strong> ${escapeHtml(payload.environment.os)} | Node ${escapeHtml(payload.environment.node)}</div>
  </div>

  <h2>Execution Summary</h2>
  <div class="grid">
    <div class="card">Total Tests<strong>${payload.totals.totalTests}</strong></div>
    <div class="card">Passed<strong>${payload.totals.passedTests}</strong></div>
    <div class="card">Failed<strong>${payload.totals.failedTests}</strong></div>
    <div class="card">Open Bugs<strong>${payload.remainingIssues.length}</strong></div>
  </div>

  <h2>Bug Severity Summary</h2>
  <p>Critical: ${payload.severityCounts.Critical} | High: ${payload.severityCounts.High} | Medium: ${payload.severityCounts.Medium} | Low: ${payload.severityCounts.Low}</p>

  <h2>Module-Wise Results</h2>
  <table>
    <thead><tr><th>Module</th><th>Total</th><th>Passed</th><th>Failed</th></tr></thead>
    <tbody>
      ${Object.entries(payload.moduleBreakdown)
        .map(
          ([mod, st]) =>
            `<tr><td>${escapeHtml(mod)}</td><td>${st.total}</td><td>${st.passed}</td><td>${st.failed}</td></tr>`
        )
        .join('')}
    </tbody>
  </table>

  <h2>Detected Bugs & Evidence</h2>
  <table>
    <thead><tr><th>ID</th><th>Severity</th><th>Title</th><th>URL</th><th>Status</th><th>Root Cause</th></tr></thead>
    <tbody>
      ${payload.bugs
        .map(
          (b) =>
            `<tr><td>${escapeHtml(b.bugCode)}</td><td><span class="badge ${b.severity}">${escapeHtml(b.severity)}</span></td><td>${escapeHtml(b.title)}</td><td>${escapeHtml(b.url)}</td><td>${escapeHtml(b.status)}</td><td>${escapeHtml(b.possibleRootCause)}</td></tr>`
        )
        .join('')}
    </tbody>
  </table>

  <h2>Applied & Verified Fixes</h2>
  <table>
    <thead><tr><th>Fix ID</th><th>Provider</th><th>File</th><th>Status</th><th>Explanation</th></tr></thead>
    <tbody>
      ${payload.appliedFixes
        .map(
          (f) =>
            `<tr><td>${escapeHtml(f.id)}</td><td>${escapeHtml(f.provider)}</td><td>${escapeHtml(f.filePath)}</td><td>${escapeHtml(f.status)}</td><td>${escapeHtml(f.explanation)}</td></tr>`
        )
        .join('')}
    </tbody>
  </table>

  <h2>Performance, Security & Accessibility</h2>
  <ul>
    <li><strong>Performance:</strong> ${payload.performance ? `Score ${payload.performance.score}/100 | LCP ${payload.performance.lcpMs}ms | FCP ${payload.performance.fcpMs}ms | CLS ${payload.performance.cls}` : 'Not run yet'}</li>
    <li><strong>Security:</strong> ${payload.security ? `Score ${payload.security.score}/100 (${payload.security.mode}) | ${payload.security.findings.length} findings` : 'Not run yet'}</li>
    <li><strong>Accessibility (axe-core):</strong> ${payload.accessibility ? `Score ${payload.accessibility.score}/100 | ${payload.accessibility.violations.length} violations` : 'Not run yet'}</li>
  </ul>

  <h2>Testing Coverage & Untested Functionality</h2>
  <p>Discovered Pages: ${payload.coverage?.discoveredPages ?? 0}, Forms: ${payload.coverage?.discoveredForms ?? 0}, APIs: ${payload.coverage?.discoveredApis ?? 0}</p>
  <p>Untested Modules: ${payload.untestedFunctionality.length ? escapeHtml(payload.untestedFunctionality.join(', ')) : 'None'}</p>
</body>
</html>`;
}

export async function generateProjectReport(
  projectId: string,
  format: 'html' | 'pdf' | 'csv' | 'json' = 'html'
): Promise<ReportRecord> {
  const payload = buildReportPayload(projectId);
  const id = `rep_${crypto.randomUUID().slice(0, 8)}`;
  const stamp = Date.now();
  const safeName = payload.project.name.replace(/[^a-zA-Z0-9_-]/g, '_').toLowerCase();
  const filename = `${safeName}-report-${stamp}.${format}`;
  const filePath = path.join(REPORTS_DIR, filename);

  if (format === 'json') {
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), 'utf8');
  } else if (format === 'csv') {
    const lines = ['Type,CodeOrModule,SeverityOrStatus,TitleOrDetails,URL'];
    for (const tc of listTestCases(projectId)) {
      lines.push(
        `TestCase,${JSON.stringify(tc.module)},${JSON.stringify(tc.status)},${JSON.stringify(tc.name)},${JSON.stringify(payload.project.url)}`
      );
    }
    for (const b of payload.bugs) {
      lines.push(
        `Bug,${JSON.stringify(b.bugCode)},${JSON.stringify(`${b.severity}/${b.status}`)},${JSON.stringify(b.title)},${JSON.stringify(b.url)}`
      );
    }
    fs.writeFileSync(filePath, lines.join('\n'), 'utf8');
  } else if (format === 'html') {
    fs.writeFileSync(filePath, renderHtml(payload), 'utf8');
  } else if (format === 'pdf') {
    const html = renderHtml(payload);
    const browser = await launchPlaywrightBrowser('chromium', true);
    try {
      const page = await browser.newPage();
      await page.setContent(html, { waitUntil: 'load' });
      await page.pdf({ path: filePath, format: 'A4', printBackground: true, margin: { top: '16mm', bottom: '16mm', left: '12mm', right: '12mm' } });
    } finally {
      await browser.close();
    }
  }

  const createdAt = new Date().toISOString();
  const title = `${payload.project.name} (${format.toUpperCase()})`;
  const summary = {
    totals: payload.totals,
    severityCounts: payload.severityCounts,
    perfScore: payload.performance?.score ?? null,
    secScore: payload.security?.score ?? null,
    a11yScore: payload.accessibility?.score ?? null,
  };

  db.prepare(
    `INSERT INTO reports (id, projectId, runId, title, format, filePath, summaryJson, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, projectId, payload.latestRun?.id || null, title, format, filePath, JSON.stringify(summary), createdAt);

  return {
    id,
    projectId,
    runId: payload.latestRun?.id || null,
    title,
    format,
    filePath,
    downloadUrl: `/artifacts/reports/${filename}`,
    summary,
    createdAt,
  };
}

export function listReports(projectId?: string): ReportRecord[] {
  const rows = projectId
    ? (db.prepare('SELECT * FROM reports WHERE projectId = ? ORDER BY createdAt DESC LIMIT 50').all(projectId) as Array<
        Record<string, unknown>
      >)
    : (db.prepare('SELECT * FROM reports ORDER BY createdAt DESC LIMIT 50').all() as Array<Record<string, unknown>>);

  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
    runId: (r.runId as string) || null,
    title: r.title as string,
    format: r.format as ReportRecord['format'],
    filePath: r.filePath as string,
    downloadUrl: `/artifacts/reports/${path.basename(r.filePath as string)}`,
    summary: safeJsonParse(r.summaryJson as string, {}),
    createdAt: r.createdAt as string,
  }));
}
