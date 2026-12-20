import { db } from '../db.ts';
import { listAccessibilityRuns } from './accessibilityService.ts';
import { listApiRequests } from './apiTesterService.ts';
import { listBugs } from './bugDetector.ts';
import { getLatestDiscovery } from './discoveryService.ts';
import { listPerformanceRuns } from './performanceService.ts';
import { listProjects } from './projectManager.ts';
import { listTestCases } from './testGenerator.ts';
import { listTestRuns } from './testRunner.ts';

export function getDashboardOverview(projectId?: string) {
  const projects = listProjects();
  const targetProjects = projectId ? projects.filter((p) => p.id === projectId) : projects;

  const allRuns = listTestRuns(projectId);
  const allBugs = listBugs(projectId);

  let totalDiscoveredPages = 0;
  let avgLoadSum = 0;
  let avgLoadCount = 0;
  let totalCases = 0;
  let passedCases = 0;
  let failedCases = 0;
  let skippedCases = 0;
  const moduleStats = new Map<string, { module: string; passed: number; failed: number; pending: number }>();

  for (const p of targetProjects) {
    const disc = getLatestDiscovery(p.id);
    if (disc) {
      totalDiscoveredPages += disc.pages.length;
      for (const pg of disc.pages) {
        if (pg.loadTimeMs > 0) {
          avgLoadSum += pg.loadTimeMs;
          avgLoadCount++;
        }
      }
    }
    const cases = listTestCases(p.id);
    for (const tc of cases) {
      totalCases++;
      if (tc.status === 'passed') passedCases++;
      else if (tc.status === 'failed') failedCases++;
      else if (tc.status === 'skipped') skippedCases++;

      const cur = moduleStats.get(tc.module) || { module: tc.module, passed: 0, failed: 0, pending: 0 };
      if (tc.status === 'passed') cur.passed++;
      else if (tc.status === 'failed') cur.failed++;
      else cur.pending++;
      moduleStats.set(tc.module, cur);
    }
  }

  const executedCases = passedCases + failedCases + skippedCases;
  const passRate = executedCases > 0 ? Number(((passedCases / executedCases) * 100).toFixed(1)) : 0;

  const criticalBugs = allBugs.filter((b) => b.severity === 'Critical').length;
  const highBugs = allBugs.filter((b) => b.severity === 'High').length;
  const mediumBugs = allBugs.filter((b) => b.severity === 'Medium').length;
  const lowBugs = allBugs.filter((b) => b.severity === 'Low').length;
  const fixedBugs = allBugs.filter((b) => b.status === 'fixed' || b.status === 'verified').length;
  const unresolvedBugs = allBugs.filter((b) => !['fixed', 'verified', 'ignored'].includes(b.status)).length;

  let apiSum = 0;
  let apiCount = 0;
  let perfScore: number | null = null;
  let a11yScore: number | null = null;
  const perfTrends: Array<{ date: string; score: number; lcpMs: number; fcpMs: number }> = [];

  for (const p of targetProjects) {
    const apis = listApiRequests(p.id);
    for (const a of apis) {
      if (typeof a.lastDurationMs === 'number') {
        apiSum += a.lastDurationMs;
        apiCount++;
      }
    }
    const perfs = listPerformanceRuns(p.id);
    if (perfs[0] && perfScore === null) perfScore = perfs[0].score;
    for (const pr of perfs.slice(0, 10).reverse()) {
      perfTrends.push({
        date: pr.createdAt.slice(11, 19),
        score: pr.score,
        lcpMs: pr.lcpMs,
        fcpMs: pr.fcpMs,
      });
    }
    const a11ys = listAccessibilityRuns(p.id);
    if (a11ys[0] && a11yScore === null) a11yScore = a11ys[0].score;
  }

  const lastDurationMs = allRuns[0]?.durationMs || 0;

  const historyChart = allRuns
    .slice(0, 12)
    .reverse()
    .map((r) => ({
      name: r.startedAt.slice(11, 19),
      passed: r.passedTests,
      failed: r.failedTests,
      durationSec: Number((r.durationMs / 1000).toFixed(1)),
    }));

  const bugSeverityChart = [
    { name: 'Critical', count: criticalBugs },
    { name: 'High', count: highBugs },
    { name: 'Medium', count: mediumBugs },
    { name: 'Low', count: lowBugs },
  ];

  // Check SQLite total runs count
  const totalRunsCount = (
    db.prepare('SELECT COUNT(*) as c FROM test_runs').get() as { c: number }
  ).c;

  return {
    metrics: {
      totalProjects: projects.length,
      totalDiscoveredPages,
      totalTestCases: totalCases,
      passedTests: passedCases,
      failedTests: failedCases,
      skippedTests: skippedCases,
      passRate,
      criticalBugs,
      highBugs,
      mediumBugs,
      lowBugs,
      fixedBugs,
      unresolvedBugs,
      avgPageLoadMs: avgLoadCount > 0 ? Math.round(avgLoadSum / avgLoadCount) : 0,
      avgApiResponseMs: apiCount > 0 ? Math.round(apiSum / apiCount) : 0,
      performanceScore: perfScore,
      accessibilityScore: a11yScore,
      lastExecutionDurationMs: lastDurationMs,
      totalRunsCount,
    },
    charts: {
      testResults: [
        { name: 'Passed', value: passedCases },
        { name: 'Failed', value: failedCases },
        { name: 'Pending/Skipped', value: Math.max(0, totalCases - passedCases - failedCases) },
      ],
      bugSeverity: bugSeverityChart,
      moduleResults: [...moduleStats.values()],
      perfTrends,
      historyChart,
    },
  };
}
