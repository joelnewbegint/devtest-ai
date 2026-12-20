import React, { useEffect, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { apiFetch } from '../api';
import type { Project, ReportItem } from '../types';

export const ReportsPage: React.FC<{
  project: Project | null;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, notify }) => {
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    const data = await apiFetch<ReportItem[]>(`/api/reports${project ? `?projectId=${project.id}` : ''}`);
    setReports(data);
  };

  useEffect(() => {
    load();
  }, [project?.id]);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;

  const generate = async (format: 'html' | 'pdf' | 'csv' | 'json') => {
    setBusy(true);
    try {
      const rep = await apiFetch<ReportItem>(`/api/projects/${project.id}/reports`, {
        method: 'POST',
        body: JSON.stringify({ format }),
      });
      notify('success', `${format.toUpperCase()} Report generated`, rep.title);
      await load();
    } catch (err) {
      notify('error', 'Report generation failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Reports & Export</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Generate and download persistent HTML, PDF, CSV, and JSON quality reports.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {(['html', 'pdf', 'csv', 'json'] as const).map((fmt) => (
            <button
              key={fmt}
              onClick={() => generate(fmt)}
              disabled={busy}
              className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white uppercase"
            >
              <FileText className="w-3.5 h-3.5" /> Generate {fmt}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 divide-y divide-slate-200 dark:divide-slate-800">
        {reports.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No reports generated yet.</div>
        ) : (
          reports.map((r) => (
            <div key={r.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-bold">{r.title}</div>
                <div className="text-slate-400 mt-0.5">
                  Created {new Date(r.createdAt).toLocaleString()} · Format: {r.format.toUpperCase()}
                </div>
              </div>
              <div className="flex items-center gap-2">
                {r.format === 'html' && (
                  <a
                    href={r.downloadUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    Preview
                  </a>
                )}
                <a
                  href={r.downloadUrl}
                  download
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 font-semibold text-white"
                >
                  <Download className="w-3.5 h-3.5" /> Export {r.format.toUpperCase()}
                </a>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
