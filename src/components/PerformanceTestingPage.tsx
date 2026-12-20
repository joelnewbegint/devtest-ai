import React, { useEffect, useState } from 'react';
import { Gauge } from 'lucide-react';
import { apiFetch } from '../api';
import type { Project } from '../types';

interface PerfRun {
  id: string;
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

export const PerformanceTestingPage: React.FC<{
  project: Project | null;
  onRefreshOverview: () => Promise<void>;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, onRefreshOverview, notify }) => {
  const [runs, setRuns] = useState<PerfRun[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!project) return;
    setRuns(await apiFetch<PerfRun[]>(`/api/projects/${project.id}/performance`));
  };

  useEffect(() => {
    load();
  }, [project?.id]);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;
  const latest = runs[0];

  const handleRun = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${project.id}/performance`, { method: 'POST' });
      notify('success', 'Lighthouse & Performance audit complete');
      await Promise.all([load(), onRefreshOverview()]);
    } catch (err) {
      notify('error', 'Performance audit failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Performance Testing (Lighthouse)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Measures Core Web Vitals, resource sizes, slow APIs, large images, render-blocking scripts, and actionable optimizations.
          </p>
        </div>
        <button
          onClick={handleRun}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Gauge className="w-4 h-4" /> {busy ? 'Running Lighthouse...' : 'Run Performance Audit'}
        </button>
      </div>

      {!latest ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
          No performance audits yet. Click "Run Performance Audit" to launch Lighthouse.
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-8 gap-3">
            {[
              ['Score', `${latest.score}/100`],
              ['FCP', `${latest.fcpMs} ms`],
              ['LCP', `${latest.lcpMs} ms`],
              ['CLS', String(latest.cls)],
              ['TBT', `${latest.tbtMs} ms`],
              ['Speed Index', `${latest.speedIndexMs} ms`],
              ['Requests', String(latest.requestCount)],
              ['Total Size', `${(latest.totalBytes / 1024).toFixed(1)} KB`],
            ].map(([k, v]) => (
              <div key={k} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
                <div className="text-[11px] text-slate-500">{k}</div>
                <div className="text-lg font-bold mt-1">{v}</div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4">
              <h3 className="text-sm font-semibold mb-2">Optimization Suggestions ({latest.engine})</h3>
              <ul className="list-disc list-inside text-xs space-y-1 text-slate-600 dark:text-slate-300">
                {latest.suggestions.map((s, i) => (
                  <li key={i}>{s}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-2 text-xs">
              <h3 className="text-sm font-semibold">Resource Bottlenecks</h3>
              <div>Slow APIs (&gt;250ms): {latest.slowApis.length}</div>
              <div>Large Images (&gt;150KB): {latest.largeImages.length}</div>
              <div>Render-Blocking Resources: {latest.renderBlocking.length}</div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
