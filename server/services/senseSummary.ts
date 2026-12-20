import { listAccessibilityRuns } from './accessibilityService.ts';
import { listBugs } from './bugDetector.ts';
import { getLatestDiscovery } from './discoveryService.ts';
import { listPerformanceRuns } from './performanceService.ts';
import { listProjects } from './projectManager.ts';
import {
  getSenseProfile,
  listApprovedDirectories,
  listSenseEvents,
  upsertSenseProfile,
} from './senseDiscovery.ts';
import { isQueuePaused, listQueueJobs } from './senseQueue.ts';
import { getMonitoringState } from './senseWatcher.ts';
import { getSystemdStatus } from './systemdService.ts';
import { listTestCases } from './testGenerator.ts';
import { listTestRuns } from './testRunner.ts';

export async function getPlaywrightSenseOverview() {
  const projects = listProjects();
  const queue = listQueueJobs(50);
  const events = listSenseEvents(60);
  const approvedDirectories = listApprovedDirectories();
  const monitoring = getMonitoringState();
  const systemd = await getSystemdStatus();

  let totalTests = 0;
  let totalPassed = 0;
  let totalFailed = 0;
  let totalBugs = 0;
  let activeProjects = 0;
  let testingProjects = 0;
  let healthyProjects = 0;
  let attentionProjects = 0;
  let blockedProjects = 0;

  const projectRows = projects.map((p) => {
    const profile = getSenseProfile(p.id) || upsertSenseProfile(p);
    const disc = getLatestDiscovery(p.id);
    const cases = listTestCases(p.id);
    const runs = listTestRuns(p.id);
    const bugs = listBugs(p.id);
    const perf = listPerformanceRuns(p.id)[0] || null;
    const a11y = listAccessibilityRuns(p.id)[0] || null;

    const passed = cases.filter((c) => c.status === 'passed').length;
    const failed = cases.filter((c) => c.status === 'failed').length;
    const skipped = cases.filter((c) => c.status === 'skipped').length;
    const executed = passed + failed + skipped;
    const passRate = executed > 0 ? Number(((passed / executed) * 100).toFixed(1)) : 0;

    const criticalBugs = bugs.filter((b) => b.severity === 'Critical' && b.status === 'open').length;
    const unresolvedBugs = bugs.filter((b) => !['fixed', 'verified', 'ignored'].includes(b.status)).length;
    const fixedBugs = bugs.filter((b) => b.status === 'fixed' || b.status === 'verified').length;

    const running = Boolean(p.serverStatus?.frontendRunning || p.serverStatus?.backendRunning);
    if (running) activeProjects++;
    const isTestingNow = queue.some((j) => j.projectId === p.id && j.status === 'running');
    if (isTestingNow || profile.healthStatus === 'testing') testingProjects++;
    else if (profile.healthStatus === 'blocked') blockedProjects++;
    else if (profile.healthStatus === 'attention' || failed > 0 || criticalBugs > 0) attentionProjects++;
    else if (runs.length > 0 && passed > 0) healthyProjects++;

    totalTests += cases.length;
    totalPassed += passed;
    totalFailed += failed;
    totalBugs += unresolvedBugs;

    return {
      project: p,
      profile,
      running,
      testingNow: isTestingNow,
      lastTestedAt: runs[0]?.startedAt || null,
      discoveredPages: disc?.pages.length || 0,
      totalTests: cases.length,
      passedTests: passed,
      failedTests: failed,
      skippedTests: skipped,
      passRate,
      criticalBugs,
      unresolvedBugs,
      fixedBugs,
      performanceScore: perf?.score ?? null,
      accessibilityScore: a11y?.score ?? null,
      recentRuns: runs.slice(0, 5),
    };
  });

  const executedTotal = totalPassed + totalFailed;
  const overallPassRate = executedTotal > 0 ? Number(((totalPassed / executedTotal) * 100).toFixed(1)) : 0;

  return {
    summary: {
      totalDetectedProjects: projects.length,
      activeProjects,
      projectsBeingTested: testingProjects,
      healthyProjects,
      attentionProjects,
      blockedProjects,
      totalDetectedBugs: totalBugs,
      overallPassRate,
    },
    monitoring: {
      ...monitoring,
      queuePaused: isQueuePaused(),
    },
    systemd,
    approvedDirectories,
    projects: projectRows,
    queue,
    events,
  };
}
