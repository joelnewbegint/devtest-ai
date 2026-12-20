import net from 'node:net';
import { httpRequest } from './httpClient.ts';
import { getProject, startProjectServers, type ProjectRecord } from './projectManager.ts';
import { getSenseProfile, logSenseEvent, setProjectHealthStatus, upsertSenseProfile } from './senseDiscovery.ts';

export function checkPortOpen(host: string, port: number, timeoutMs = 800): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(timeoutMs);
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    socket.once('error', () => {
      socket.destroy();
      resolve(false);
    });
    socket.connect(port, host);
  });
}

export async function verifyApplicationHealth(url: string): Promise<{ healthy: boolean; status: number }> {
  try {
    const res = await httpRequest(url, { method: 'GET', timeoutMs: 3000 });
    return { healthy: res.status > 0 && res.status < 500, status: res.status };
  } catch {
    return { healthy: false, status: 0 };
  }
}

export async function ensureProjectReady(projectId: string): Promise<{
  ready: boolean;
  reusedExisting: boolean;
  blockedReason?: string;
  project: ProjectRecord;
}> {
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');

  const profile = upsertSenseProfile(project);

  if (profile.isNativeMobile) {
    const reason = 'React Native / Expo project requires Appium or native Android emulator; Playwright web runner skipped.';
    setProjectHealthStatus(projectId, 'blocked', reason);
    return { ready: false, reusedExisting: false, blockedReason: reason, project };
  }

  if (profile.blockedReason) {
    setProjectHealthStatus(projectId, 'blocked', profile.blockedReason);
    logSenseEvent('project_blocked', `Project "${project.name}" blocked: ${profile.blockedReason}`, projectId);
    return { ready: false, reusedExisting: false, blockedReason: profile.blockedReason, project };
  }

  // 1. Check if application is already listening & healthy -> reuse it!
  const health = await verifyApplicationHealth(project.url);
  if (health.healthy) {
    logSenseEvent('server_reused', `Reusing already-running server at ${project.url} (HTTP ${health.status})`, projectId);
    return { ready: true, reusedExisting: true, project };
  }

  // 2. Check if port is occupied by another unrelated process
  const parsed = new URL(project.url);
  const port = Number(parsed.port || (parsed.protocol === 'https:' ? 443 : 80));
  const portBusy = await checkPortOpen(parsed.hostname, port);
  if (portBusy) {
    const reason = `Port ${port} on ${parsed.hostname} is already occupied but ${project.url} did not return a healthy HTTP response.`;
    setProjectHealthStatus(projectId, 'blocked', reason);
    return { ready: false, reusedExisting: false, blockedReason: reason, project };
  }

  // 3. Start local project servers if directory and startup command exist
  if (!project.directory || (!project.frontendCmd && !project.backendCmd)) {
    const reason = `Server is not running at ${project.url} and no local startup command is configured.`;
    setProjectHealthStatus(projectId, 'blocked', reason);
    return { ready: false, reusedExisting: false, blockedReason: reason, project };
  }

  logSenseEvent('server_starting', `Starting dev server for "${project.name}" (${project.frontendCmd || project.backendCmd})`, projectId);
  await startProjectServers(projectId, 'all');

  // Wait up to 15s for health
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    const check = await verifyApplicationHealth(project.url);
    if (check.healthy) {
      logSenseEvent('server_ready', `Application "${project.name}" healthy at ${project.url}`, projectId);
      return { ready: true, reusedExisting: false, project: getProject(projectId, false)! };
    }
  }

  const reason = `Started server command, but ${project.url} did not become healthy within 15s.`;
  setProjectHealthStatus(projectId, 'blocked', reason);
  return { ready: false, reusedExisting: false, blockedReason: reason, project };
}
