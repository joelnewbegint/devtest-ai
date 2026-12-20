import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  AlertOctagon,
  Bot,
  Bug,
  CheckCircle2,
  FolderPlus,
  GitBranch,
  Globe,
  Pause,
  Play,
  Radar,
  RefreshCw,
  Server,
  ShieldAlert,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import { apiFetch, getSocket } from '../api';
import type { ModuleId, Project } from '../types';

interface SenseOverview {
  summary: {
    totalDetectedProjects: number;
    activeProjects: number;
    projectsBeingTested: number;
    healthyProjects: number;
    attentionProjects: number;
    blockedProjects: number;
    totalDetectedBugs: number;
    overallPassRate: number;
  };
  monitoring: {
    monitoringActive: boolean;
    watchedDirectories: string[];
    queuePaused: boolean;
  };
  systemd: {
    installed: boolean;
    active: boolean;
    enabled: boolean;
    statusText: string;
    logs: string;
    servicePath: string;
  };
  approvedDirectories: Array<{ path: string; enabled: boolean; createdAt: string }>;
  projects: Array<{
    project: Project;
    profile: {
      architecture: string;
      ports: number[];
      databaseType: string;
      apiRoutes: Array<{ method: string; path: string }>;
      authSystem: string;
      existingTestConfig: string;
      gitBranch: string;
      gitStatus: string;
      lastModifiedAt: string;
      healthStatus: string;
      blockedReason: string;
      testStrategy: { engine: string; mode: string; checks: string[] };
      testPlan: Array<{ step: string; target: string; priority: string }>;
      isNativeMobile: boolean;
    };
    running: boolean;
    testingNow: boolean;
    lastTestedAt: string | null;
    discoveredPages: number;
    totalTests: number;
    passedTests: number;
    failedTests: number;
    skippedTests: number;
    passRate: number;
    criticalBugs: number;
    unresolvedBugs: number;
    fixedBugs: number;
    performanceScore: number | null;
    accessibilityScore: number | null;
  }>;
  queue: Array<{
    id: string;
    projectId: string;
    projectName?: string;
    triggerType: string;
    mode: string;
    reason: string;
    status: string;
    createdAt: string;
    errorMsg: string;
  }>;
  events: Array<{
    id: string;
    eventType: string;
    message: string;
    createdAt: string;
  }>;
}

export const PlaywrightSensePage: React.FC<{
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onNavigate: (mod: ModuleId) => void;
  onRefreshProjects: () => Promise<void>;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ activeProjectId, onSelectProject, onNavigate, onRefreshProjects, notify }) => {
  const [data, setData] = useState<SenseOverview | null>(null);
  const [newDir, setNewDir] = useState('');
  const [testMode, setTestMode] = useState<'quick_scan' | 'smart_changed' | 'full_regression' | 'daily_health'>('smart_changed');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await apiFetch<SenseOverview>('/api/sense/overview');
      setData(res);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    load();
    const socket = getSocket();
    const refresh = () => load();
    socket.on('sense:queue', refresh);
    socket.on('sense:event', refresh);
    socket.on('sense:project-updated', refresh);
    return () => {
      socket.off('sense:queue', refresh);
      socket.off('sense:event', refresh);
      socket.off('sense:project-updated', refresh);
    };
  }, [load]);

  const runAction = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      notify('success', label);
      await Promise.all([load(), onRefreshProjects()]);
    } catch (err) {
      notify('error', `${label} failed`, String(err));
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return <div className="text-xs text-slate-500">Loading Playwright Sense telemetry...</div>;
  }

  const s = data.summary;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2">
            <Radar className="w-5 h-5 text-cyan-400" /> Playwright Sense — Autonomous Discovery & Testing
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Persistent project registry, file/Git watchers, sequential 16GB-safe testing queue, and Linux Mint systemd daemon.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={testMode}
            onChange={(e) => setTestMode(e.target.value as typeof testMode)}
            aria-label="Testing mode"
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
          >
            <option value="quick_scan">Mode: Quick Scan</option>
            <option value="smart_changed">Mode: Smart Changed-File</option>
            <option value="full_regression">Mode: Full Regression</option>
            <option value="daily_health">Mode: Daily Health Check</option>
          </select>

          <button
            onClick={() =>
              runAction('Discovered all approved projects', () =>
                apiFetch('/api/sense/discover-all', { method: 'POST' })
              )
            }
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Discover All Projects
          </button>

          <button
            onClick={() =>
              runAction('Queued all projects for testing', () =>
                apiFetch('/api/sense/test-all', { method: 'POST', body: JSON.stringify({ mode: testMode }) })
              )
            }
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Play className="w-3.5 h-3.5" /> Test All Projects
          </button>

          {activeProjectId && (
            <>
              <button
                onClick={() =>
                  runAction('Queued selected project', () =>
                    apiFetch(`/api/sense/projects/${activeProjectId}/enqueue`, {
                      method: 'POST',
                      body: JSON.stringify({ mode: testMode }),
                    })
                  )
                }
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-indigo-500/40 text-indigo-400 hover:bg-indigo-500/10 px-3 py-1.5 text-xs font-semibold"
              >
                Test Selected Project
              </button>
              <button
                onClick={() =>
                  runAction('Queued failed test cases for retest', () =>
                    apiFetch(`/api/sense/projects/${activeProjectId}/retest-failed`, { method: 'POST' })
                  )
                }
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 text-amber-400 hover:bg-amber-500/10 px-3 py-1.5 text-xs font-semibold"
              >
                Retest Failed Cases
              </button>
            </>
          )}
        </div>
      </div>

      {/* Monitoring & Navigation Controls */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold ${
              data.monitoring.monitoringActive && !data.monitoring.queuePaused
                ? 'bg-emerald-500/15 text-emerald-500'
                : 'bg-amber-500/15 text-amber-500'
            }`}
          >
            <span className="w-2 h-2 rounded-full bg-current" />
            {data.monitoring.monitoringActive && !data.monitoring.queuePaused
              ? 'Automatic Monitoring Active'
              : 'Monitoring Paused'}
          </span>

          <button
            onClick={() =>
              runAction('Automatic monitoring started', () =>
                apiFetch('/api/sense/monitoring/start', { method: 'POST' })
              )
            }
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-2.5 py-1 text-white font-semibold"
          >
            <Play className="w-3 h-3" /> Start Automatic Monitoring
          </button>
          <button
            onClick={() =>
              runAction('Automatic monitoring paused', () =>
                apiFetch('/api/sense/monitoring/pause', { method: 'POST' })
              )
            }
            className="inline-flex items-center gap-1 rounded-lg bg-amber-600 hover:bg-amber-500 px-2.5 py-1 text-white font-semibold"
          >
            <Pause className="w-3 h-3" /> Pause Automatic Monitoring
          </button>
          <button
            onClick={() =>
              runAction('Stopped active testing & cleared queue', () =>
                apiFetch('/api/sense/testing/stop', { method: 'POST' })
              )
            }
            className="inline-flex items-center gap-1 rounded-lg bg-rose-600 hover:bg-rose-500 px-2.5 py-1 text-white font-semibold"
          >
            <Square className="w-3 h-3" /> Stop Testing
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 text-xs">
          <button onClick={() => onNavigate('browser')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1">
            <Globe className="w-3 h-3" /> View Live Browser
          </button>
          <button onClick={() => onNavigate('bugs')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1">
            <Bug className="w-3 h-3" /> View Bugs
          </button>
          <button onClick={() => onNavigate('fixer')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1">
            <Bot className="w-3 h-3" /> Review AI Fixes
          </button>
          <button onClick={() => onNavigate('reports')} className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1 hover:bg-slate-100 dark:hover:bg-slate-800">
            Generate Report
          </button>
        </div>
      </div>

      {/* Global Overview Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
        {[
          { label: 'Detected Projects', value: s.totalDetectedProjects, tone: 'text-indigo-500', icon: Server },
          { label: 'Active Servers', value: s.activeProjects, tone: 'text-emerald-500', icon: Activity },
          { label: 'Testing Now', value: s.projectsBeingTested, tone: 'text-sky-500', icon: RefreshCw },
          { label: 'Healthy Projects', value: s.healthyProjects, tone: 'text-emerald-500', icon: CheckCircle2 },
          { label: 'Needs Attention', value: s.attentionProjects, tone: 'text-amber-500', icon: ShieldAlert },
          { label: 'Blocked Projects', value: s.blockedProjects, tone: 'text-rose-500', icon: XCircle },
          { label: 'Unresolved Bugs', value: s.totalDetectedBugs, tone: 'text-rose-500', icon: AlertOctagon },
          { label: 'Overall Pass Rate', value: `${s.overallPassRate}%`, tone: 'text-emerald-500', icon: CheckCircle2 },
        ].map((c) => {
          const Icon = c.icon;
          return (
            <div key={c.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
              <div className="flex items-center justify-between text-[11px] text-slate-500">
                <span className="truncate">{c.label}</span>
                <Icon className={`w-3.5 h-3.5 ${c.tone} shrink-0`} />
              </div>
              <div className="text-lg font-bold mt-1">{c.value}</div>
            </div>
          );
        })}
      </div>

      {/* Discovered Project Registry */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold">Auto-Discovered Project Registry ({data.projects.length})</h3>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {data.projects.map((row) => {
            const { project: p, profile } = row;
            const isSelected = p.id === activeProjectId;
            return (
              <div
                key={p.id}
                onClick={() => onSelectProject(p.id)}
                className={`cursor-pointer rounded-xl border p-4 space-y-2.5 transition ${
                  isSelected
                    ? 'border-indigo-500 bg-indigo-50/30 dark:bg-indigo-950/20'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80'
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-sm">{p.name}</span>
                      <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px]">
                        {p.framework}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                          row.running ? 'bg-emerald-500/15 text-emerald-500' : 'bg-slate-500/15 text-slate-400'
                        }`}
                      >
                        {row.running ? 'Running' : 'Stopped'}
                      </span>
                      <span
                        className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          profile.healthStatus === 'healthy'
                            ? 'bg-emerald-500/15 text-emerald-500'
                            : profile.healthStatus === 'blocked'
                            ? 'bg-rose-500/15 text-rose-500'
                            : profile.healthStatus === 'testing'
                            ? 'bg-sky-500/15 text-sky-400'
                            : profile.healthStatus === 'attention'
                            ? 'bg-amber-500/15 text-amber-500'
                            : 'bg-slate-500/15 text-slate-400'
                        }`}
                      >
                        {profile.healthStatus}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">{p.directory || p.url}</div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      runAction(`Queued ${p.name}`, () =>
                        apiFetch(`/api/sense/projects/${p.id}/enqueue`, {
                          method: 'POST',
                          body: JSON.stringify({ mode: testMode }),
                        })
                      );
                    }}
                    className="rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1 text-[11px] font-semibold text-white"
                  >
                    Queue Test
                  </button>
                </div>

                {profile.blockedReason && (
                  <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 p-2 text-[11px] text-rose-400">
                    Blocked: {profile.blockedReason}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                  <div className="rounded bg-slate-50 dark:bg-slate-950 p-2">
                    <div className="text-slate-400">Architecture</div>
                    <div className="font-semibold truncate">{profile.architecture}</div>
                  </div>
                  <div className="rounded bg-slate-50 dark:bg-slate-950 p-2">
                    <div className="text-slate-400">DB & Auth</div>
                    <div className="font-semibold truncate">{profile.databaseType} · {profile.authSystem}</div>
                  </div>
                  <div className="rounded bg-slate-50 dark:bg-slate-950 p-2">
                    <div className="text-slate-400">Git</div>
                    <div className="font-semibold flex items-center gap-1 truncate">
                      <GitBranch className="w-3 h-3" /> {profile.gitBranch || '—'} ({profile.gitStatus})
                    </div>
                  </div>
                  <div className="rounded bg-slate-50 dark:bg-slate-950 p-2">
                    <div className="text-slate-400">Ports & Pages</div>
                    <div className="font-semibold">
                      :{profile.ports.join(', ') || '—'} · {row.discoveredPages} pg
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] pt-1 border-t border-slate-200 dark:border-slate-800">
                  <div>
                    Tests: <span className="text-emerald-500 font-semibold">{row.passedTests}P</span> /{' '}
                    <span className="text-rose-500 font-semibold">{row.failedTests}F</span> /{' '}
                    <span>{row.totalTests}T</span> ({row.passRate}%)
                  </div>
                  <div>
                    Bugs: <span className="text-rose-500">{row.criticalBugs} Crit</span> ·{' '}
                    <span>{row.unresolvedBugs} Open</span> ·{' '}
                    <span className="text-emerald-500">{row.fixedBugs} Fixed</span>
                  </div>
                  <div className="text-slate-400">
                    Perf: {row.performanceScore ?? '—'} · A11y: {row.accessibilityScore ?? '—'}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Queue, Events, Directories & Systemd */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        {/* Testing Queue */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Persistent Testing Queue ({data.queue.length})
          </h3>
          <div className="space-y-1.5 max-h-64 overflow-auto text-xs">
            {data.queue.length === 0 ? (
              <div className="text-slate-500">Queue is idle.</div>
            ) : (
              data.queue.map((j) => (
                <div key={j.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold truncate">
                      {j.projectName} · <span className="font-mono text-indigo-400">{j.mode}</span>
                    </div>
                    <div className="text-[11px] text-slate-400 truncate">{j.reason || j.triggerType}</div>
                    {j.errorMsg && <div className="text-[10px] text-rose-400 truncate">{j.errorMsg}</div>}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px] font-semibold">
                      {j.status}
                    </span>
                    {j.status === 'queued' && (
                      <button
                        onClick={() =>
                          runAction('Cancelled queued job', () =>
                            apiFetch(`/api/sense/queue/${j.id}/cancel`, { method: 'POST' })
                          )
                        }
                        className="text-rose-400 hover:underline text-[11px]"
                      >
                        Cancel
                      </button>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Live Trigger & Execution Logs */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
            Autonomous Activity & Trigger Log
          </h3>
          <div className="space-y-1.5 max-h-64 overflow-auto text-[11px] font-mono">
            {data.events.map((ev) => (
              <div key={ev.id} className="rounded bg-slate-50 dark:bg-slate-950 p-2">
                <span className="text-cyan-400">[{ev.eventType}]</span> {ev.message}
              </div>
            ))}
          </div>
        </div>

        {/* Approved Directories & Systemd Service */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-2 text-xs">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Approved Development Directories
            </h3>
            <div className="flex gap-1.5">
              <input
                value={newDir}
                onChange={(e) => setNewDir(e.target.value)}
                placeholder="/path/to/your/projects"
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1 font-mono"
              />
              <button
                onClick={() => {
                  if (!newDir.trim()) return;
                  runAction('Approved directory added', () =>
                    apiFetch('/api/sense/directories', { method: 'POST', body: JSON.stringify({ path: newDir }) })
                  );
                  setNewDir('');
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 text-white px-2.5 py-1 font-semibold"
              >
                <FolderPlus className="w-3.5 h-3.5" /> Add
              </button>
            </div>
            <div className="space-y-1">
              {data.approvedDirectories.map((d) => (
                <div key={d.path} className="flex items-center justify-between rounded bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono">
                  <span className="truncate">{d.path}</span>
                  <button
                    onClick={() =>
                      runAction('Removed directory', () =>
                        apiFetch('/api/sense/directories', { method: 'DELETE', body: JSON.stringify({ path: d.path }) })
                      )
                    }
                    className="text-rose-400 hover:text-rose-300"
                    title="Remove directory"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Linux Mint Systemd User Service
              </h3>
              <span className={data.systemd.active ? 'text-emerald-500 font-semibold' : 'text-amber-500 font-semibold'}>
                {data.systemd.installed ? (data.systemd.active ? 'Active' : 'Inactive') : 'Not Installed'}
              </span>
            </div>
            <div className="font-mono text-[11px] text-slate-400 truncate">{data.systemd.servicePath}</div>
            {data.systemd.installed && (
              <div className="flex flex-wrap gap-1.5">
                {(['start', 'stop', 'restart', 'enable', 'disable'] as const).map((act) => (
                  <button
                    key={act}
                    onClick={() =>
                      runAction(`Systemd ${act}`, () =>
                        apiFetch(`/api/sense/systemd/${act}`, { method: 'POST' })
                      )
                    }
                    className="rounded border border-slate-300 dark:border-slate-700 px-2 py-1 uppercase text-[10px] font-semibold hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {act}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
