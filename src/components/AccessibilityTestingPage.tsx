import React, { useEffect, useState } from 'react';
import { Accessibility } from 'lucide-react';
import { apiFetch } from '../api';
import type { Project } from '../types';

interface A11yRun {
  id: string;
  url: string;
  score: number;
  passesCount: number;
  incompleteCount: number;
  violations: Array<{
    id: string;
    impact: string;
    description: string;
    help: string;
    helpUrl: string;
    nodes: Array<{ target: string[]; html: string; failureSummary: string }>;
  }>;
  createdAt: string;
}

export const AccessibilityTestingPage: React.FC<{
  project: Project | null;
  onRefreshOverview: () => Promise<void>;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, onRefreshOverview, notify }) => {
  const [runs, setRuns] = useState<A11yRun[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!project) return;
    setRuns(await apiFetch<A11yRun[]>(`/api/projects/${project.id}/accessibility`));
  };

  useEffect(() => {
    load();
  }, [project?.id]);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;
  const latest = runs[0];

  const handleRun = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${project.id}/accessibility`, { method: 'POST' });
      notify('success', 'axe-core Accessibility audit complete');
      await Promise.all([load(), onRefreshOverview()]);
    } catch (err) {
      notify('error', 'Accessibility audit failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Accessibility Testing (axe-core)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Audits WCAG contrast, missing alt text, form labels, ARIA attributes, heading hierarchy, and focus/keyboard accessibility.
          </p>
        </div>
        <button
          onClick={handleRun}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Accessibility className="w-4 h-4" /> {busy ? 'Auditing...' : 'Run axe-core Audit'}
        </button>
      </div>

      {latest && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
              <div className="text-xs text-slate-500">Accessibility Score</div>
              <div className="text-xl font-bold">{latest.score}/100</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
              <div className="text-xs text-slate-500">Violations</div>
              <div className="text-xl font-bold text-rose-500">{latest.violations.length}</div>
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
              <div className="text-xs text-slate-500">Passed Checks</div>
              <div className="text-xl font-bold text-emerald-500">{latest.passesCount}</div>
            </div>
          </div>

          {latest.violations.map((v) => (
            <div key={v.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 text-xs space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-amber-500/15 text-amber-500 px-2 py-0.5 font-semibold uppercase">
                    {v.impact}
                  </span>
                  <span className="font-bold text-sm">{v.help}</span>
                </div>
                <a href={v.helpUrl} target="_blank" rel="noreferrer" className="text-indigo-500 hover:underline">
                  WCAG Docs
                </a>
              </div>
              <p className="text-slate-600 dark:text-slate-300">{v.description}</p>
              <div className="space-y-1">
                {v.nodes.slice(0, 3).map((n, i) => (
                  <pre key={i} className="rounded bg-slate-950 text-slate-300 p-2 text-[11px] font-mono overflow-auto">
                    {n.target.join(' ')} → {n.html}
                  </pre>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
