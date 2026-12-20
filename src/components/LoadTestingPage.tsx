import React, { useEffect, useState } from 'react';
import { Flame } from 'lucide-react';
import { apiFetch } from '../api';
import type { Project, ToolStatus } from '../types';

interface LoadRun {
  id: string;
  url: string;
  engine: string;
  vus: number;
  durationSec: number;
  rps: number;
  avgMs: number;
  p95Ms: number;
  errorRate: number;
  successCount: number;
  failCount: number;
  createdAt: string;
}

export const LoadTestingPage: React.FC<{
  project: Project | null;
  tools: ToolStatus[];
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, tools, notify }) => {
  const [runs, setRuns] = useState<LoadRun[]>([]);
  const [vus, setVus] = useState(5);
  const [durationSec, setDurationSec] = useState(5);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!project) return;
    setRuns(await apiFetch<LoadRun[]>(`/api/projects/${project.id}/load`));
  };

  useEffect(() => {
    load();
  }, [project?.id]);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;
  const k6Tool = tools.find((t) => t.id === 'k6');
  const latest = runs[0];

  const handleRun = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${project.id}/load`, {
        method: 'POST',
        body: JSON.stringify({ vus, durationSec, authorizedLocalConfirmed: confirmed }),
      });
      notify('success', 'Load test finished');
      await load();
    } catch (err) {
      notify('error', 'Load test blocked or failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">Load Testing (Grafana k6)</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Conservative load testing restricted strictly to localhost or authorized staging targets (max 25 VUs, 30s).
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3 text-xs">
        <div>
          <span className="font-semibold">Grafana k6 Status: </span>
          <span className={k6Tool?.installed ? 'text-emerald-500' : 'text-amber-500'}>
            {k6Tool?.installed ? k6Tool.details : 'Not installed (using built-in conservative Node HTTP runner)'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2">
            Virtual Users (1-25):
            <input
              type="number"
              min={1}
              max={25}
              value={vus}
              onChange={(e) => setVus(Number(e.target.value))}
              className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1"
            />
          </label>
          <label className="flex items-center gap-2">
            Duration (2-30s):
            <input
              type="number"
              min={2}
              max={30}
              value={durationSec}
              onChange={(e) => setDurationSec(Number(e.target.value))}
              className="w-20 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1"
            />
          </label>
          <label className="inline-flex items-center gap-1.5 text-amber-500 font-medium">
            <input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            Confirm authorized local/staging target
          </label>
          <button
            onClick={handleRun}
            disabled={busy || !confirmed}
            className="inline-flex items-center gap-1.5 rounded-lg bg-orange-600 hover:bg-orange-500 disabled:opacity-40 px-3.5 py-2 font-semibold text-white"
          >
            <Flame className="w-4 h-4" /> {busy ? 'Running...' : 'Start Load Test'}
          </button>
        </div>
      </div>

      {latest && (
        <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-3">
          {[
            ['Requests/sec', `${latest.rps} rps`],
            ['Avg Response', `${latest.avgMs} ms`],
            ['P95 Latency', `${latest.p95Ms} ms`],
            ['Error Rate', `${latest.errorRate}%`],
            ['Successful', String(latest.successCount)],
            ['Failed', String(latest.failCount)],
          ].map(([k, v]) => (
            <div key={k} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
              <div className="text-[11px] text-slate-500">{k}</div>
              <div className="text-lg font-bold mt-1">{v}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
