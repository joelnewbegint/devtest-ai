import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import cors from 'cors';
import express, { type NextFunction, type Request, type Response } from 'express';
import { Server as SocketServer } from 'socket.io';
import { ARTIFACTS_DIR, getAppSettings, saveAppSettings } from './db.ts';
import { listAccessibilityRuns, runAccessibilityTest } from './services/accessibilityService.ts';
import {
  analyzeAndProposeFix,
  applyApprovedFix,
  listFixes,
  retestAndVerifyFix,
  rollbackFix,
} from './services/aiFixerService.ts';
import { executeApiRequest, listApiRequests } from './services/apiTesterService.ts';
import { detectBugsForProject, listBugs, setBugDetectorSocket, updateBugStatus } from './services/bugDetector.ts';
import { discoverApplication, getLatestDiscovery, setDiscoverySocket } from './services/discoveryService.ts';
import { listLoadRuns, runLoadTest } from './services/loadTestService.ts';
import { getDashboardOverview } from './services/overviewService.ts';
import { listPerformanceRuns, runPerformanceTest } from './services/performanceService.ts';
import {
  captureSessionTelemetry,
  executeBrowserAction,
  getBrowserSessions,
  killAllBrowserSessions,
  listAllCliSessions,
  listArtifacts,
  pruneOldArtifacts,
  setBrowserSocket,
  startBrowserSession,
  startNativePlaywrightDashboard,
  stopBrowserSession,
} from './services/playwrightCliService.ts';
import {
  browseDirectories,
  createProject,
  deleteProject,
  detectProjectStack,
  getProject,
  getProjectServerLogs,
  listProjects,
  setProjectManagerSocket,
  startProjectServers,
  stopAllProjectServers,
  stopProjectServers,
  updateProject,
} from './services/projectManager.ts';
import { generateProjectReport, listReports } from './services/reportService.ts';
import { listResponsiveRuns, runResponsiveTest } from './services/responsiveService.ts';
import { listSecurityRuns, runSecurityScan } from './services/securityService.ts';
import {
  addApprovedDirectory,
  discoverAllApprovedProjects,
  listApprovedDirectories,
  listSenseEvents,
  removeApprovedDirectory,
  setSenseDiscoverySocket,
} from './services/senseDiscovery.ts';
import {
  cancelQueuedJob,
  enqueueTestJob,
  listQueueJobs,
  recoverInterruptedQueue,
  setSenseQueueSocket,
  stopActiveAndClearPending,
  type TestingMode,
} from './services/senseQueue.ts';
import { getPlaywrightSenseOverview } from './services/senseSummary.ts';
import {
  pauseAutomaticMonitoring,
  startAutomaticMonitoring,
  stopAutomaticMonitoring,
} from './services/senseWatcher.ts';
import { controlSystemdService, getSystemdStatus } from './services/systemdService.ts';
import { generateTestsForProject, listTestCases } from './services/testGenerator.ts';
import {
  launchPlaywrightHtmlReport,
  launchPlaywrightTestUI,
  listTestRuns,
  runPlaywrightTests,
  setTestRunnerSocket,
  stopTestRun,
} from './services/testRunner.ts';
import { getSystemTelemetry, inspectPlaywrightCli, inspectToolsStatus } from './services/toolInspector.ts';

const PORT = Number(process.env.DEVTEST_PORT || 4173);
const HOST = '127.0.0.1';

const app = express();
app.use(cors({ origin: /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/ }));
app.use(express.json({ limit: '5mb' }));
app.use('/artifacts', express.static(ARTIFACTS_DIR));

const server = http.createServer(app);
const io = new SocketServer(server, {
  cors: { origin: /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/ },
});

setProjectManagerSocket(io);
setBrowserSocket(io);
setDiscoverySocket(io);
setTestRunnerSocket(io);
setBugDetectorSocket(io);
setSenseDiscoverySocket(io);
setSenseQueueSocket(io);

function asyncRoute(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch(next);
  };
}

// Health & System Telemetry
app.get(
  '/api/health',
  asyncRoute(async (_req, res) => {
    const [telemetry, cli, tools] = await Promise.all([
      getSystemTelemetry(),
      inspectPlaywrightCli(),
      inspectToolsStatus(),
    ]);
    res.json({ ok: true, telemetry, playwrightCli: cli, tools, settings: getAppSettings() });
  })
);

app.get(
  '/api/telemetry',
  asyncRoute(async (_req, res) => {
    res.json(await getSystemTelemetry());
  })
);

app.get(
  '/api/tools',
  asyncRoute(async (_req, res) => {
    const [cli, tools] = await Promise.all([inspectPlaywrightCli(true), inspectToolsStatus()]);
    res.json({ playwrightCli: cli, tools });
  })
);

// Settings
app.get('/api/settings', (_req, res) => {
  res.json(getAppSettings());
});

app.put('/api/settings', (req, res) => {
  const updated = saveAppSettings(req.body || {});
  res.json(updated);
});

app.post('/api/artifacts/prune', (_req, res) => {
  pruneOldArtifacts();
  res.json({ ok: true, artifacts: listArtifacts() });
});

app.get('/api/artifacts', (_req, res) => {
  res.json(listArtifacts());
});

// Overview
app.get('/api/overview', (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
  res.json(getDashboardOverview(projectId));
});

// Directory Browser & Stack Detection
app.get('/api/fs/browse', (req, res) => {
  const dir = typeof req.query.dir === 'string' ? req.query.dir : undefined;
  res.json(browseDirectories(dir));
});

app.post('/api/projects/detect', (req, res) => {
  const { directory } = req.body as { directory: string };
  res.json(detectProjectStack(directory || ''));
});

// Project Manager
app.get('/api/projects', (_req, res) => {
  res.json(listProjects());
});

app.post('/api/projects', (req, res) => {
  const project = createProject(req.body);
  res.status(201).json(project);
});

app.put('/api/projects/:id', (req, res) => {
  res.json(updateProject(String(req.params.id), req.body));
});

app.delete(
  '/api/projects/:id',
  asyncRoute(async (req, res) => {
    await deleteProject(String(req.params.id));
    res.json({ ok: true });
  })
);

app.post(
  '/api/projects/:id/server/start',
  asyncRoute(async (req, res) => {
    const target = (req.body?.target || 'all') as 'all' | 'frontend' | 'backend';
    const result = await startProjectServers(String(req.params.id), target);
    res.json({ ...result, project: getProject(String(req.params.id), true) });
  })
);

app.post(
  '/api/projects/:id/server/stop',
  asyncRoute(async (req, res) => {
    const target = (req.body?.target || 'all') as 'all' | 'frontend' | 'backend';
    await stopProjectServers(String(req.params.id), target);
    res.json({ ok: true, project: getProject(String(req.params.id), true) });
  })
);

app.get('/api/projects/:id/server/logs', (req, res) => {
  res.json(getProjectServerLogs(String(req.params.id)));
});

// Discovery
app.get('/api/projects/:id/discovery', (req, res) => {
  res.json(getLatestDiscovery(String(req.params.id)));
});

app.post(
  '/api/projects/:id/discovery',
  asyncRoute(async (req, res) => {
    const result = await discoverApplication(String(req.params.id));
    res.json(result);
  })
);

// Automated Testing
app.get('/api/projects/:id/tests', (req, res) => {
  res.json(listTestCases(String(req.params.id)));
});

app.post(
  '/api/projects/:id/tests/generate',
  asyncRoute(async (req, res) => {
    const cases = await generateTestsForProject(String(req.params.id));
    res.json(cases);
  })
);

app.post(
  '/api/projects/:id/tests/run',
  asyncRoute(async (req, res) => {
    const { testIds, moduleFilter, type } = (req.body || {}) as {
      testIds?: string[];
      moduleFilter?: string;
      type?: string;
    };
    const run = await runPlaywrightTests({
      projectId: String(req.params.id),
      testIds,
      moduleFilter,
      type,
    });
    res.json(run);
  })
);

app.post('/api/runs/:runId/stop', (req, res) => {
  const stopped = stopTestRun(String(req.params.runId));
  res.json({ stopped });
});

app.get('/api/runs', (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
  res.json(listTestRuns(projectId));
});

app.get('/api/runs/compare', (req, res) => {
  const runAId = String(req.query.a || '');
  const runBId = String(req.query.b || '');
  const runs = listTestRuns();
  const a = runs.find((r) => r.id === runAId) || null;
  const b = runs.find((r) => r.id === runBId) || null;
  res.json({ a, b });
});

app.post('/api/projects/:id/playwright-ui', (req, res) => {
  res.json(launchPlaywrightTestUI(String(req.params.id)));
});

app.post('/api/projects/:id/playwright-report', (req, res) => {
  res.json(launchPlaywrightHtmlReport(String(req.params.id)));
});

// Universal Orchestrations: Quick Scan & Full Application Test
app.post(
  '/api/projects/:id/quick-scan',
  asyncRoute(async (req, res) => {
    const id = String(req.params.id);
    io.emit('scan:progress', { projectId: id, step: 'Discovering pages & APIs...' });
    const discovery = await discoverApplication(id);
    io.emit('scan:progress', { projectId: id, step: 'Detecting reproducible bugs...' });
    const bugs = await detectBugsForProject(id);
    io.emit('scan:progress', { projectId: id, step: 'Running passive security & accessibility checks...' });
    const [security, accessibility] = await Promise.all([
      runSecurityScan({ projectId: id, mode: 'passive' }),
      runAccessibilityTest(id),
    ]);
    io.emit('scan:progress', { projectId: id, step: 'Quick Scan complete' });
    res.json({ discovery, bugs, security, accessibility });
  })
);

app.post(
  '/api/projects/:id/full-test',
  asyncRoute(async (req, res) => {
    const id = String(req.params.id);
    io.emit('scan:progress', { projectId: id, step: 'Step 1/6: Application Discovery...' });
    const discovery = await discoverApplication(id);
    io.emit('scan:progress', { projectId: id, step: 'Step 2/6: Generating Playwright Tests...' });
    const testCases = await generateTestsForProject(id);
    io.emit('scan:progress', { projectId: id, step: 'Step 3/6: Executing Automated Test Suite...' });
    const testRun = await runPlaywrightTests({ projectId: id, type: 'full_test' });
    io.emit('scan:progress', { projectId: id, step: 'Step 4/6: Detecting Bugs with Traces & Screenshots...' });
    const bugs = await detectBugsForProject(id);
    io.emit('scan:progress', { projectId: id, step: 'Step 5/6: Responsive & Accessibility Audits...' });
    const responsive = await runResponsiveTest(id);
    const accessibility = await runAccessibilityTest(id);
    io.emit('scan:progress', { projectId: id, step: 'Step 6/6: Performance & Passive Security Audits...' });
    const performance = await runPerformanceTest(id);
    const security = await runSecurityScan({ projectId: id, mode: 'passive' });
    io.emit('scan:progress', { projectId: id, step: 'Full Application Test complete' });
    res.json({ discovery, testCasesCount: testCases.length, testRun, bugs, responsive, accessibility, performance, security });
  })
);

// Bug Detection & AI Bug Fixer
app.get('/api/bugs', (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
  res.json(listBugs(projectId));
});

app.post(
  '/api/projects/:id/bugs/detect',
  asyncRoute(async (req, res) => {
    const bugs = await detectBugsForProject(String(req.params.id), req.body?.url);
    res.json(bugs);
  })
);

app.patch('/api/bugs/:id', (req, res) => {
  res.json(updateBugStatus(String(req.params.id), req.body.status));
});

app.get('/api/fixes', (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
  res.json(listFixes(projectId));
});

app.post(
  '/api/bugs/:id/analyze',
  asyncRoute(async (req, res) => {
    const proposal = await analyzeAndProposeFix(String(req.params.id));
    res.json(proposal);
  })
);

app.post(
  '/api/projects/:id/bugs/analyze-all',
  asyncRoute(async (req, res) => {
    const openBugs = listBugs(String(req.params.id)).filter((b) => b.status === 'open');
    const results = [];
    for (const b of openBugs) {
      results.push(await analyzeAndProposeFix(b.id));
    }
    res.json(results);
  })
);

app.post('/api/fixes/:id/apply', (req, res) => {
  if (!req.body?.approved) {
    res.status(400).json({ error: 'Explicit user approval (approved: true) is required before modifying source code.' });
    return;
  }
  res.json(applyApprovedFix(String(req.params.id)));
});

app.post('/api/fixes/:id/rollback', (req, res) => {
  res.json(rollbackFix(String(req.params.id)));
});

app.post(
  '/api/fixes/:id/retest',
  asyncRoute(async (req, res) => {
    res.json(await retestAndVerifyFix(String(req.params.id)));
  })
);

// Live Browser (Playwright CLI)
app.get('/api/browser/sessions', (_req, res) => {
  res.json(getBrowserSessions());
});

app.get(
  '/api/browser/cli-sessions',
  asyncRoute(async (_req, res) => {
    res.json({ output: await listAllCliSessions() });
  })
);

app.post(
  '/api/browser/start',
  asyncRoute(async (req, res) => {
    const state = await startBrowserSession(req.body || {});
    res.json(state);
  })
);

app.post(
  '/api/browser/stop',
  asyncRoute(async (req, res) => {
    const state = await stopBrowserSession(req.body?.session || 'default');
    res.json(state);
  })
);

app.post(
  '/api/browser/kill-all',
  asyncRoute(async (_req, res) => {
    const output = await killAllBrowserSessions();
    res.json({ ok: true, output });
  })
);

app.post(
  '/api/browser/action',
  asyncRoute(async (req, res) => {
    const result = await executeBrowserAction(req.body);
    res.json(result);
  })
);

app.post(
  '/api/browser/refresh-telemetry',
  asyncRoute(async (req, res) => {
    const state = await captureSessionTelemetry(req.body?.session || 'default');
    res.json(state);
  })
);

app.post(
  '/api/browser/native-dashboard',
  asyncRoute(async (_req, res) => {
    res.json(await startNativePlaywrightDashboard());
  })
);

// API Testing Studio
app.get('/api/projects/:id/api-requests', (req, res) => {
  res.json(listApiRequests(String(req.params.id)));
});

app.post(
  '/api/projects/:id/api-requests/execute',
  asyncRoute(async (req, res) => {
    const result = await executeApiRequest({ ...req.body, projectId: String(req.params.id) });
    res.json(result);
  })
);

// Responsive Testing
app.get('/api/projects/:id/responsive', (req, res) => {
  res.json(listResponsiveRuns(String(req.params.id)));
});

app.post(
  '/api/projects/:id/responsive',
  asyncRoute(async (req, res) => {
    res.json(await runResponsiveTest(String(req.params.id), req.body?.url));
  })
);

// Performance Testing
app.get('/api/projects/:id/performance', (req, res) => {
  res.json(listPerformanceRuns(String(req.params.id)));
});

app.post(
  '/api/projects/:id/performance',
  asyncRoute(async (req, res) => {
    res.json(await runPerformanceTest(String(req.params.id), req.body?.url));
  })
);

// Security Testing
app.get('/api/projects/:id/security', (req, res) => {
  res.json(listSecurityRuns(String(req.params.id)));
});

app.post(
  '/api/projects/:id/security',
  asyncRoute(async (req, res) => {
    res.json(await runSecurityScan({ ...req.body, projectId: String(req.params.id) }));
  })
);

// Accessibility Testing
app.get('/api/projects/:id/accessibility', (req, res) => {
  res.json(listAccessibilityRuns(String(req.params.id)));
});

app.post(
  '/api/projects/:id/accessibility',
  asyncRoute(async (req, res) => {
    res.json(await runAccessibilityTest(String(req.params.id), req.body?.url));
  })
);

// Load Testing
app.get('/api/projects/:id/load', (req, res) => {
  res.json(listLoadRuns(String(req.params.id)));
});

app.post(
  '/api/projects/:id/load',
  asyncRoute(async (req, res) => {
    res.json(await runLoadTest({ ...req.body, projectId: String(req.params.id) }));
  })
);

// Reports
app.get('/api/reports', (req, res) => {
  const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined;
  res.json(listReports(projectId));
});

app.post(
  '/api/projects/:id/reports',
  asyncRoute(async (req, res) => {
    const format = (req.body?.format || 'html') as 'html' | 'pdf' | 'csv' | 'json';
    const report = await generateProjectReport(String(req.params.id), format);
    res.json(report);
  })
);

// Playwright Sense Autonomous Discovery, Queue, Monitoring & Systemd
app.get(
  '/api/sense/overview',
  asyncRoute(async (_req, res) => {
    res.json(await getPlaywrightSenseOverview());
  })
);

app.get('/api/sense/directories', (_req, res) => {
  res.json(listApprovedDirectories());
});

app.post('/api/sense/directories', (req, res) => {
  const dir = addApprovedDirectory(String(req.body?.path || ''));
  startAutomaticMonitoring();
  res.json(dir);
});

app.delete('/api/sense/directories', (req, res) => {
  removeApprovedDirectory(String(req.body?.path || ''));
  startAutomaticMonitoring();
  res.json({ ok: true });
});

app.post('/api/sense/discover-all', (_req, res) => {
  const result = discoverAllApprovedProjects();
  res.json(result);
});

app.post('/api/sense/test-all', (req, res) => {
  const mode = (req.body?.mode || 'smart_changed') as TestingMode;
  const projects = listProjects();
  const jobs = projects.map((p) =>
    enqueueTestJob({
      projectId: p.id,
      triggerType: 'manual_batch',
      mode,
      reason: 'Test All Projects triggered from dashboard',
      priority: 2,
    })
  );
  res.json({ queued: jobs.length, jobs });
});

app.post('/api/sense/projects/:id/enqueue', (req, res) => {
  const mode = (req.body?.mode || 'manual') as TestingMode;
  const job = enqueueTestJob({
    projectId: String(req.params.id),
    triggerType: 'manual',
    mode,
    reason: req.body?.reason || `Manual ${mode} run`,
    priority: 1,
  });
  res.json(job);
});

app.post('/api/sense/projects/:id/retest-failed', (req, res) => {
  const projectId = String(req.params.id);
  const failed = listTestCases(projectId).filter((c) => c.status === 'failed');
  if (!failed.length) {
    res.json({ message: 'No failed test cases to retest.' });
    return;
  }
  const job = enqueueTestJob({
    projectId,
    triggerType: 'manual',
    mode: 'smart_changed',
    reason: `Retest ${failed.length} failed test case(s)`,
    targetFiles: failed.map((f) => f.module),
    priority: 1,
  });
  res.json(job);
});

app.post('/api/sense/monitoring/start', (_req, res) => {
  saveAppSettings({ autoMonitoringEnabled: true });
  startAutomaticMonitoring();
  res.json({ ok: true });
});

app.post('/api/sense/monitoring/pause', (_req, res) => {
  saveAppSettings({ autoMonitoringEnabled: false });
  pauseAutomaticMonitoring();
  res.json({ ok: true });
});

app.post('/api/sense/testing/stop', (_req, res) => {
  stopActiveAndClearPending();
  res.json({ ok: true });
});

app.get('/api/sense/queue', (_req, res) => {
  res.json(listQueueJobs(50));
});

app.post('/api/sense/queue/:jobId/cancel', (req, res) => {
  cancelQueuedJob(String(req.params.jobId));
  res.json({ ok: true });
});

app.get('/api/sense/events', (_req, res) => {
  res.json(listSenseEvents(80));
});

app.get(
  '/api/sense/systemd',
  asyncRoute(async (_req, res) => {
    res.json(await getSystemdStatus());
  })
);

app.post(
  '/api/sense/systemd/:action',
  asyncRoute(async (req, res) => {
    const action = String(req.params.action) as 'start' | 'stop' | 'restart' | 'enable' | 'disable';
    if (!['start', 'stop', 'restart', 'enable', 'disable'].includes(action)) {
      res.status(400).json({ error: 'Invalid systemd action' });
      return;
    }
    res.json(await controlSystemdService(action));
  })
);

// Serve built frontend in production mode
const distDir = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir));
  app.get(/^\/(?!api|artifacts|socket\.io).*/, (_req, res) => {
    res.sendFile(path.join(distDir, 'index.html'));
  });
}

app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : String(err);
  res.status(400).json({ error: message });
});

// Periodic telemetry push for Linux Mint CPU/RAM monitoring
setInterval(() => {
  getSystemTelemetry()
    .then((tel) => io.emit('system:telemetry', tel))
    .catch(() => {});
}, 5000);

async function shutdown() {
  stopAutomaticMonitoring();
  await stopAllProjectServers().catch(() => {});
  await killAllBrowserSessions().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, () => {
  console.log(`DevTest AI backend listening on http://${HOST}:${PORT}`);
  recoverInterruptedQueue();
  discoverAllApprovedProjects();
  if (getAppSettings().autoMonitoringEnabled) {
    startAutomaticMonitoring();
  }
});
