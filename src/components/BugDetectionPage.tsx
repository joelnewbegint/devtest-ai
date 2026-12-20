import React, { useState } from 'react';
import { Bug, Download, Search, Sparkles } from 'lucide-react';
import { apiFetch } from '../api';
import type { BugItem, Project } from '../types';

const SEV_BADGE: Record<string, string> = {
  Critical: 'bg-rose-500/15 text-rose-500 border-rose-500/30',
  High: 'bg-orange-500/15 text-orange-500 border-orange-500/30',
  Medium: 'bg-amber-500/15 text-amber-500 border-amber-500/30',
  Low: 'bg-sky-500/15 text-sky-500 border-sky-500/30',
};

export const BugDetectionPage: React.FC<{
  project: Project | null;
  bugs: BugItem[];
  onRefresh: () => Promise<void>;
  onGoToFixer: () => void;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, bugs, onRefresh, onGoToFixer, notify }) => {
  const [severityFilter, setSeverityFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [selectedBug, setSelectedBug] = useState<BugItem | null>(null);
  const [busy, setBusy] = useState(false);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;

  const filtered = bugs.filter((b) => {
    if (severityFilter !== 'All' && b.severity !== severityFilter) return false;
    if (search && !`${b.bugCode} ${b.title} ${b.url}`.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const active = selectedBug && bugs.find((b) => b.id === selectedBug.id) ? selectedBug : filtered[0] || null;

  const handleDetect = async () => {
    setBusy(true);
    try {
      const found = await apiFetch<BugItem[]>(`/api/projects/${project.id}/bugs/detect`, { method: 'POST' });
      notify('info', 'Bug scan complete', `Recorded ${found.length} reproducible issue(s).`);
      await onRefresh();
    } catch (err) {
      notify('error', 'Bug detection failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAnalyze = async (bugId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/bugs/${bugId}/analyze`, { method: 'POST' });
      notify('success', 'AI diagnostic fix proposed', 'Review the diff in AI Bug Fixer before applying.');
      await onRefresh();
      onGoToFixer();
    } catch (err) {
      notify('error', 'Analysis failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Automatic Bug Detection</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Reproducible defects with console errors, network evidence, screenshots, traces, and root-cause diagnostics.
          </p>
        </div>
        <button
          onClick={handleDetect}
          disabled={busy}
          className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white"
        >
          <Bug className="w-4 h-4" /> {busy ? 'Scanning...' : 'Detect Bugs'}
        </button>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="relative">
          <Search className="w-3.5 h-3.5 absolute left-2.5 top-2 text-slate-400" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter bugs..."
            className="pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs w-64"
          />
        </div>
        {['All', 'Critical', 'High', 'Medium', 'Low'].map((sev) => (
          <button
            key={sev}
            onClick={() => setSeverityFilter(sev)}
            className={`rounded-lg px-2.5 py-1.5 text-xs font-medium ${
              severityFilter === sev
                ? 'bg-indigo-600 text-white'
                : 'border border-slate-300 dark:border-slate-700'
            }`}
          >
            {sev}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 divide-y divide-slate-200 dark:divide-slate-800 max-h-[580px] overflow-auto">
          {filtered.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              No bugs recorded yet. Click "Detect Bugs" to inspect your running application.
            </div>
          ) : (
            filtered.map((b) => (
              <button
                key={b.id}
                onClick={() => setSelectedBug(b)}
                className={`w-full text-left p-3 transition hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                  active?.id === b.id ? 'bg-indigo-50/40 dark:bg-indigo-950/25' : ''
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-bold text-indigo-500">{b.bugCode}</span>
                  <div className="flex items-center gap-1.5">
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${SEV_BADGE[b.severity]}`}>
                      {b.severity}
                    </span>
                    <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[10px]">{b.status}</span>
                  </div>
                </div>
                <div className="text-xs font-semibold mt-1">{b.title}</div>
                <div className="text-[11px] font-mono text-slate-400 truncate mt-0.5">{b.url}</div>
              </button>
            ))
          )}
        </div>

        {/* Evidence Drawer */}
        <div className="xl:col-span-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-4">
          {!active ? (
            <div className="text-xs text-slate-500 p-6 text-center">Select a bug to inspect its full evidence.</div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-bold text-indigo-500">{active.bugCode}</span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${SEV_BADGE[active.severity]}`}>
                      {active.severity}
                    </span>
                    <span className="text-xs text-slate-400">Module: {active.module}</span>
                  </div>
                  <h3 className="text-base font-bold mt-1">{active.title}</h3>
                  <div className="text-xs font-mono text-slate-500">{active.url}</div>
                </div>
                <button
                  onClick={() => handleAnalyze(active.id)}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Analyze & Propose Fix
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
                  <div className="font-semibold text-emerald-500 mb-1">Expected Result</div>
                  <div>{active.expectedResult}</div>
                </div>
                <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
                  <div className="font-semibold text-rose-500 mb-1">Actual Result</div>
                  <div className="break-words">{active.actualResult}</div>
                </div>
              </div>

              <div className="text-xs">
                <div className="font-semibold mb-1">Reproduction Steps</div>
                <ol className="list-decimal list-inside space-y-0.5 text-slate-600 dark:text-slate-300">
                  {active.reproSteps.map((s, idx) => (
                    <li key={idx}>{s}</li>
                  ))}
                </ol>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="font-semibold mb-1">Possible Root Cause</div>
                  <p className="text-slate-600 dark:text-slate-300">{active.possibleRootCause}</p>
                  {active.affectedFile && (
                    <div className="mt-1 font-mono text-[11px] text-indigo-400 truncate">File: {active.affectedFile}</div>
                  )}
                </div>
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                  <div className="font-semibold mb-1">Suggested Fix</div>
                  <p className="text-slate-600 dark:text-slate-300">{active.suggestedFix}</p>
                </div>
              </div>

              {(active.consoleErrors.length > 0 || active.networkEvidence.length > 0) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                  <div>
                    <div className="font-semibold mb-1">Console Errors</div>
                    <pre className="max-h-28 overflow-auto rounded bg-slate-950 text-rose-300 p-2 text-[11px] font-mono">
                      {active.consoleErrors.join('\n') || 'None'}
                    </pre>
                  </div>
                  <div>
                    <div className="font-semibold mb-1">Network Evidence</div>
                    <pre className="max-h-28 overflow-auto rounded bg-slate-950 text-amber-300 p-2 text-[11px] font-mono">
                      {active.networkEvidence.map((n) => `${n.status} ${n.method} ${n.url}`).join('\n') || 'None'}
                    </pre>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3">
                {active.screenshotPath && (
                  <div className="space-y-1">
                    <div className="text-xs font-semibold">Screenshot Evidence</div>
                    <img
                      src={active.screenshotPath}
                      alt={active.title}
                      className="max-h-52 rounded-lg border border-slate-300 dark:border-slate-700"
                    />
                  </div>
                )}
                {active.tracePath && (
                  <a
                    href={active.tracePath}
                    download
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <Download className="w-3.5 h-3.5" /> Download Playwright Trace (.zip)
                  </a>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
