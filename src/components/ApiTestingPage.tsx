import React, { useEffect, useState } from 'react';
import { Send, ShieldCheck } from 'lucide-react';
import { apiFetch } from '../api';
import type { Project } from '../types';

interface ApiHistoryItem {
  id: string;
  name: string;
  method: string;
  url: string;
  lastStatus: number | null;
  lastDurationMs: number | null;
  createdAt: string;
}

export const ApiTestingPage: React.FC<{
  project: Project | null;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, notify }) => {
  const [method, setMethod] = useState('GET');
  const [url, setUrl] = useState(project ? `${project.url}/api/health` : 'http://127.0.0.1:4180/api/products');
  const [headersText, setHeadersText] = useState('{\n  "Accept": "application/json"\n}');
  const [queryText, setQueryText] = useState('{}');
  const [bodyText, setBodyText] = useState('{}');
  const [expectedStatus, setExpectedStatus] = useState('200');
  const [allowMutating, setAllowMutating] = useState(false);
  const [history, setHistory] = useState<ApiHistoryItem[]>([]);
  const [response, setResponse] = useState<{
    status: number;
    statusText: string;
    durationMs: number;
    headers: Record<string, string>;
    body: string;
    assertionResults: Array<{ assertion: { field: string; expected: string }; passed: boolean; actual: string }>;
  } | null>(null);
  const [busy, setBusy] = useState(false);

  const loadHistory = async () => {
    if (!project) return;
    const data = await apiFetch<ApiHistoryItem[]>(`/api/projects/${project.id}/api-requests`);
    setHistory(data);
  };

  useEffect(() => {
    if (project) {
      setUrl(`${project.url.replace(/\/$/, '')}/api/products`);
      loadHistory();
    }
  }, [project?.id]);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      const headers = JSON.parse(headersText || '{}');
      const query = JSON.parse(queryText || '{}');
      const res = await apiFetch<typeof response>(`/api/projects/${project.id}/api-requests/execute`, {
        method: 'POST',
        body: JSON.stringify({
          method,
          url,
          headers,
          query,
          body: bodyText,
          allowMutating,
          assertions: expectedStatus ? [{ field: 'status', expected: expectedStatus }] : [],
        }),
      });
      setResponse(res);
      await loadHistory();
    } catch (err) {
      notify('error', 'API request blocked or failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-xl font-bold">API Testing Studio</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Lightweight Postman-style API tester. Read-only GET requests are safe by default; mutating methods require explicit permission.
        </p>
      </div>

      <form onSubmit={handleSend} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
        <div className="flex flex-wrap gap-2">
          <select
            value={method}
            onChange={(e) => setMethod(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-bold"
          >
            {['GET', 'POST', 'PUT', 'PATCH', 'DELETE'].map((m) => (
              <option key={m}>{m}</option>
            ))}
          </select>
          <input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            className="flex-1 min-w-[240px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-xs font-mono"
          />
          <input
            value={expectedStatus}
            onChange={(e) => setExpectedStatus(e.target.value)}
            placeholder="Assert status (200)"
            className="w-32 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 text-xs font-mono"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-4 py-2 text-xs font-semibold text-white"
          >
            <Send className="w-3.5 h-3.5" /> {busy ? 'Sending...' : 'Send'}
          </button>
        </div>

        {['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && (
          <label className="inline-flex items-center gap-2 text-xs text-amber-500 font-medium">
            <input type="checkbox" checked={allowMutating} onChange={(e) => setAllowMutating(e.target.checked)} />
            <ShieldCheck className="w-3.5 h-3.5" /> Allow data-modifying request ({method}) against this target
          </label>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <div>
            <div className="font-semibold mb-1">Headers (JSON)</div>
            <textarea
              value={headersText}
              onChange={(e) => setHeadersText(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 font-mono text-[11px]"
            />
          </div>
          <div>
            <div className="font-semibold mb-1">Query Params (JSON)</div>
            <textarea
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 font-mono text-[11px]"
            />
          </div>
          <div>
            <div className="font-semibold mb-1">Request Body (JSON)</div>
            <textarea
              value={bodyText}
              onChange={(e) => setBodyText(e.target.value)}
              rows={4}
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-2 font-mono text-[11px]"
            />
          </div>
        </div>
      </form>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-bold">Response Viewer</span>
            {response && (
              <div className="flex items-center gap-3 font-mono">
                <span className={response.status < 400 ? 'text-emerald-500 font-bold' : 'text-rose-500 font-bold'}>
                  {response.status} {response.statusText}
                </span>
                <span className="text-slate-400">{response.durationMs}ms</span>
              </div>
            )}
          </div>
          {response?.assertionResults?.map((a, i) => (
            <div key={i} className={`text-xs font-mono ${a.passed ? 'text-emerald-500' : 'text-rose-500'}`}>
              Assertion {a.assertion.field} == {a.assertion.expected}: {a.passed ? 'PASS' : `FAIL (got ${a.actual})`}
            </div>
          ))}
          <pre className="h-64 overflow-auto rounded-lg bg-slate-950 text-slate-200 p-3 text-[11px] font-mono">
            {response ? response.body : 'Send a request to inspect status, headers, and response payload.'}
          </pre>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4">
          <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">Request History</h3>
          <div className="space-y-1.5 max-h-72 overflow-auto text-xs">
            {history.map((h) => (
              <button
                key={h.id}
                onClick={() => {
                  setMethod(h.method);
                  setUrl(h.url);
                }}
                className="w-full text-left rounded-lg border border-slate-200 dark:border-slate-800 p-2 hover:bg-slate-50 dark:hover:bg-slate-800/50"
              >
                <div className="flex justify-between font-mono text-[11px]">
                  <span className="font-bold text-indigo-500">{h.method}</span>
                  <span>
                    {h.lastStatus} · {h.lastDurationMs}ms
                  </span>
                </div>
                <div className="truncate font-mono text-[11px] text-slate-400 mt-0.5">{h.url}</div>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
