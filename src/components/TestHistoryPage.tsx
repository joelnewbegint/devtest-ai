import React, { useEffect, useState } from 'react';
import { GitCompare, History } from 'lucide-react';
import { apiFetch } from '../api';
import type { Project, TestRun } from '../types';

export const TestHistoryPage: React.FC<{
  project: Project | null;
}> = ({ project }) => {
  const [runs, setRuns] = useState<TestRun[]>([]);
  const [runA, setRunA] = useState('');
  const [runB, setRunB] = useState('');

  useEffect(() => {
    apiFetch<TestRun[]>(`/api/runs${project ? `?projectId=${project.id}` : ''}`).then((data) => {
      setRuns(data);
      if (data[0]) setRunA(data[0].id);
      if (data[1]) setRunB(data[1].id);
    });
  }, [project?.id]);

  const a = runs.find((r) => r.id === runA);
  const b = runs.find((r) => r.id === runB);

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold flex items-center gap-2">
          <History className="w-5 h-5 text-indigo-500" /> Persistent Test History (SQLite)
        </h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Historical test executions preserved across restarts with side-by-side comparison.
        </p>
      </div>

      {/* Compare Results */}
      {runs.length >= 2 && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <span className="font-semibold flex items-center gap-1.5">
              <GitCompare className="w-4 h-4 text-indigo-500" /> Compare Results:
            </span>
            <select
              value={runA}
              onChange={(e) => setRunA(e.target.value)}
              className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1"
            >
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} ({r.type} · {new Date(r.startedAt).toLocaleString()})
                </option>
              ))}
            </select>
            <span>vs</span>
            <select
              value={runB}
              onChange={(e) => setRunB(e.target.value)}
              className="rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-1"
            >
              {runs.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id} ({r.type} · {new Date(r.startedAt).toLocaleString()})
                </option>
              ))}
            </select>
          </div>
          {a && b && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
                <div className="font-mono font-bold text-indigo-400">{a.id}</div>
                <div>Passed: {a.passedTests} | Failed: {a.failedTests} | Duration: {(a.durationMs / 1000).toFixed(2)}s</div>
              </div>
              <div className="rounded-lg bg-slate-50 dark:bg-slate-950 p-3">
                <div className="font-mono font-bold text-emerald-400">{b.id}</div>
                <div>Passed: {b.passedTests} | Failed: {b.failedTests} | Duration: {(b.durationMs / 1000).toFixed(2)}s</div>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-x-auto">
        <table className="w-full text-xs text-left">
          <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
            <tr>
              <th className="p-3">Run ID</th>
              <th className="p-3">Type</th>
              <th className="p-3">Status</th>
              <th className="p-3">Passed / Total</th>
              <th className="p-3">Failed</th>
              <th className="p-3">Duration</th>
              <th className="p-3">Started</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {runs.map((r) => (
              <tr key={r.id}>
                <td className="p-3 font-mono">{r.id}</td>
                <td className="p-3">{r.type}</td>
                <td className="p-3">
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold ${
                      r.status === 'passed' ? 'bg-emerald-500/15 text-emerald-500' : 'bg-rose-500/15 text-rose-500'
                    }`}
                  >
                    {r.status}
                  </span>
                </td>
                <td className="p-3">
                  {r.passedTests} / {r.totalTests}
                </td>
                <td className="p-3 text-rose-500">{r.failedTests}</td>
                <td className="p-3">{(r.durationMs / 1000).toFixed(2)}s</td>
                <td className="p-3 text-slate-400">{new Date(r.startedAt).toLocaleString()}</td>
              </tr>
            ))}
            {runs.length === 0 && (
              <tr>
                <td colSpan={7} className="p-6 text-center text-slate-500">
                  No test runs recorded yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
