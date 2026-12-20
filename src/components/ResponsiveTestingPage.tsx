import React, { useEffect, useState } from 'react';
import { MonitorSmartphone } from 'lucide-react';
import { apiFetch } from '../api';
import type { Project } from '../types';

interface ViewportResult {
  id: string;
  label: string;
  width: number;
  height: number;
  horizontalOverflowPx: number;
  clippedElementsCount: number;
  overlappingControlsCount: number;
  tinyTouchTargetsCount: number;
  issues: string[];
  screenshotUrl: string;
}

interface ResponsiveRun {
  id: string;
  url: string;
  results: ViewportResult[];
  issuesCount: number;
  createdAt: string;
}

export const ResponsiveTestingPage: React.FC<{
  project: Project | null;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, notify }) => {
  const [runs, setRuns] = useState<ResponsiveRun[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!project) return;
    setRuns(await apiFetch<ResponsiveRun[]>(`/api/projects/${project.id}/responsive`));
  };

  useEffect(() => {
    load();
  }, [project?.id]);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;

  const latest = runs[0];

  const handleRun = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${project.id}/responsive`, { method: 'POST' });
      notify('success', 'Responsive viewport scan complete');
      await load();
    } catch (err) {
      notify('error', 'Responsive scan failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Responsive Testing (7 Viewports)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Tests Small Mobile, Android Mobile, iPhone, Tablet, Laptop, Desktop, and Large Desktop with side-by-side screenshots.
          </p>
        </div>
        <button
          onClick={handleRun}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white"
        >
          <MonitorSmartphone className="w-4 h-4" /> {busy ? 'Capturing 7 Viewports...' : 'Run Responsive Scan'}
        </button>
      </div>

      {!latest ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-xs text-slate-500">
          No responsive runs yet. Click "Run Responsive Scan" to capture all 7 viewports.
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {latest.results.map((vp) => (
            <div key={vp.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold">
                  {vp.label} ({vp.width}×{vp.height})
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                    vp.issues.length === 0 ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                  }`}
                >
                  {vp.issues.length === 0 ? 'Pass' : `${vp.issues.length} issue(s)`}
                </span>
              </div>
              <img
                src={vp.screenshotUrl}
                alt={`${vp.label} screenshot`}
                className="w-full h-44 object-contain bg-slate-950 rounded-lg border border-slate-800"
              />
              {vp.issues.length > 0 && (
                <ul className="text-[11px] text-rose-400 space-y-0.5 list-disc list-inside">
                  {vp.issues.map((iss, idx) => (
                    <li key={idx}>{iss}</li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
