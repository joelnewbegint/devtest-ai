import React, { useEffect, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { apiFetch } from '../api';
import type { Project, ToolStatus } from '../types';

interface SecurityRun {
  id: string;
  url: string;
  mode: string;
  score: number;
  findings: Array<{ id: string; category: string; severity: string; title: string; description: string; remediation: string }>;
  headers: Record<string, string>;
  createdAt: string;
}

export const SecurityTestingPage: React.FC<{
  project: Project | null;
  tools: ToolStatus[];
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, tools, notify }) => {
  const [runs, setRuns] = useState<SecurityRun[]>([]);
  const [activeMode, setActiveMode] = useState(false);
  const [authorizedConfirmed, setAuthorizedConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!project) return;
    setRuns(await apiFetch<SecurityRun[]>(`/api/projects/${project.id}/security`));
  };

  useEffect(() => {
    load();
  }, [project?.id]);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;
  const zapTool = tools.find((t) => t.id === 'owasp-zap');
  const latest = runs[0];

  const handleScan = async () => {
    setBusy(true);
    try {
      await apiFetch(`/api/projects/${project.id}/security`, {
        method: 'POST',
        body: JSON.stringify({
          mode: activeMode ? 'active' : 'passive',
          authorizedLocalConfirmed: authorizedConfirmed,
        }),
      });
      notify('success', 'Security scan complete');
      await load();
    } catch (err) {
      notify('error', 'Security scan blocked or failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Security Testing</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Passive inspection by default (headers, cookies, CORS, secret leaks, npm audit). Active probes restricted strictly to authorized local/staging targets.
          </p>
        </div>
        <button
          onClick={handleScan}
          disabled={busy || (activeMode && !authorizedConfirmed)}
          className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3.5 py-2 text-xs font-semibold text-white"
        >
          <ShieldCheck className="w-4 h-4" /> {busy ? 'Scanning...' : activeMode ? 'Run Authorized Active Scan' : 'Run Passive Security Scan'}
        </button>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div>
          <span className="font-semibold">OWASP ZAP Status: </span>
          <span className={zapTool?.installed ? 'text-emerald-500' : 'text-amber-500'}>
            {zapTool?.installed ? zapTool.details : 'Not installed (using built-in passive header/cookie/CORS/audit scanner)'}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex items-center gap-1.5">
            <input type="checkbox" checked={activeMode} onChange={(e) => setActiveMode(e.target.checked)} />
            Enable Active Scan Mode
          </label>
          {activeMode && (
            <label className="inline-flex items-center gap-1.5 text-amber-500 font-medium">
              <input
                type="checkbox"
                checked={authorizedConfirmed}
                onChange={(e) => setAuthorizedConfirmed(e.target.checked)}
              />
              I confirm this is an authorized local/staging target
            </label>
          )}
        </div>
      </div>

      {latest && (
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 flex items-center justify-between">
            <div className="text-sm font-semibold">Security Score: {latest.score}/100 ({latest.mode})</div>
            <div className="text-xs text-slate-400">{latest.findings.length} finding(s)</div>
          </div>
          {latest.findings.map((f) => (
            <div key={f.id} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 text-xs space-y-1">
              <div className="flex items-center gap-2">
                <span className="rounded-full bg-rose-500/15 text-rose-500 px-2 py-0.5 font-semibold">{f.severity}</span>
                <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5">{f.category}</span>
                <span className="font-bold text-sm">{f.title}</span>
              </div>
              <p className="text-slate-600 dark:text-slate-300">{f.description}</p>
              <p className="text-emerald-500">Remediation: {f.remediation}</p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
