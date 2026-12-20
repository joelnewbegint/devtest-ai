import React, { useEffect, useState } from 'react';
import { CheckSquare, Code2, ExternalLink, Play, RefreshCw, Sparkles, Square } from 'lucide-react';
import { apiFetch, getSocket } from '../api';
import type { Project, TestCase } from '../types';

export const AutomatedTestingPage: React.FC<{
  project: Project | null;
  onRefreshOverview: () => Promise<void>;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, onRefreshOverview, notify }) => {
  const [tests, setTests] = useState<TestCase[]>([]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [moduleFilter, setModuleFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [previewTest, setPreviewTest] = useState<TestCase | null>(null);
  const [liveLogs, setLiveLogs] = useState<string[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadTests = async () => {
    if (!project) return;
    try {
      const data = await apiFetch<TestCase[]>(`/api/projects/${project.id}/tests`);
      setTests(data);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadTests();
  }, [project?.id]);

  useEffect(() => {
    const socket = getSocket();
    const onLog = (ev: { projectId: string; line: string }) => {
      if (ev.projectId === project?.id) {
        setLiveLogs((prev) => [...prev.slice(-80), ev.line]);
      }
    };
    const onStarted = (ev: { runId: string; projectId: string }) => {
      if (ev.projectId === project?.id) setActiveRunId(ev.runId);
    };
    const onFinished = (ev: { projectId: string }) => {
      if (ev.projectId === project?.id) {
        setActiveRunId(null);
        loadTests();
        onRefreshOverview();
      }
    };
    socket.on('test:log', onLog);
    socket.on('test:run-started', onStarted);
    socket.on('test:run-finished', onFinished);
    return () => {
      socket.off('test:log', onLog);
      socket.off('test:run-started', onStarted);
      socket.off('test:run-finished', onFinished);
    };
  }, [project?.id]);

  if (!project) {
    return <div className="text-sm text-slate-500">Select or add a project in Project Manager first.</div>;
  }

  const modules = ['all', ...new Set(tests.map((t) => t.module))];
  const filtered = tests.filter((t) => {
    if (moduleFilter !== 'all' && t.module !== moduleFilter) return false;
    if (search && !t.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const handleGenerate = async () => {
    setBusy(true);
    try {
      const created = await apiFetch<TestCase[]>(`/api/projects/${project.id}/tests/generate`, { method: 'POST' });
      setTests(created);
      notify('success', 'Test cases generated', `${created.length} Playwright Test specs created.`);
      await onRefreshOverview();
    } catch (err) {
      notify('error', 'Test generation failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRun = async (ids?: string[], mod?: string) => {
    setBusy(true);
    setLiveLogs([]);
    try {
      const run = await apiFetch<{ passedTests: number; failedTests: number; totalTests: number }>(
        `/api/projects/${project.id}/tests/run`,
        {
          method: 'POST',
          body: JSON.stringify({ testIds: ids, moduleFilter: mod }),
        }
      );
      notify(
        run.failedTests > 0 ? 'warning' : 'success',
        'Test execution completed',
        `${run.passedTests}/${run.totalTests} passed, ${run.failedTests} failed`
      );
      await loadTests();
      await onRefreshOverview();
    } catch (err) {
      notify('error', 'Test run failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    if (!activeRunId) return;
    await apiFetch(`/api/runs/${activeRunId}/stop`, { method: 'POST' });
    notify('info', 'Test run stopped');
    setActiveRunId(null);
  };

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Automated Testing (Playwright Test)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Generate reusable Playwright test suites and execute individual tests, selected modules, or the full suite.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={handleGenerate}
            disabled={busy}
            className="inline-flex items-center gap-1.5 rounded-lg bg-violet-600 hover:bg-violet-500 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Sparkles className="w-3.5 h-3.5" /> Generate Test Cases
          </button>
          <button
            onClick={() => handleRun(selectedIds.length ? selectedIds : undefined, moduleFilter !== 'all' ? moduleFilter : undefined)}
            disabled={busy || tests.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Play className="w-3.5 h-3.5" /> {selectedIds.length ? `Run Selected (${selectedIds.length})` : 'Run All Tests'}
          </button>
          {activeRunId && (
            <button
              onClick={handleStop}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Square className="w-3.5 h-3.5" /> Stop
            </button>
          )}
          <button
            onClick={() =>
              apiFetch<{ message: string }>(`/api/projects/${project.id}/playwright-ui`, { method: 'POST' }).then((r) =>
                notify('info', 'Playwright Test UI', r.message)
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs"
          >
            <ExternalLink className="w-3.5 h-3.5" /> Playwright UI
          </button>
          <button
            onClick={() =>
              apiFetch<{ message: string }>(`/api/projects/${project.id}/playwright-report`, { method: 'POST' }).then(
                (r) => notify('info', 'Playwright HTML Report', r.message)
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs"
          >
            <ExternalLink className="w-3.5 h-3.5" /> HTML Report
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search test cases..."
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs w-64"
        />
        <select
          value={moduleFilter}
          onChange={(e) => setModuleFilter(e.target.value)}
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
        >
          {modules.map((m) => (
            <option key={m} value={m}>
              Module: {m}
            </option>
          ))}
        </select>
        <button
          onClick={() =>
            setSelectedIds(selectedIds.length === filtered.length ? [] : filtered.map((f) => f.id))
          }
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs"
        >
          <CheckSquare className="w-3.5 h-3.5" /> Toggle All
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden">
          <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-[520px] overflow-auto">
            {filtered.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No test cases yet. Click "Generate Test Cases" to inspect your app and generate Playwright specs.
              </div>
            ) : (
              filtered.map((tc) => (
                <div key={tc.id} className="p-3 flex items-start justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <input
                      type="checkbox"
                      checked={selectedIds.includes(tc.id)}
                      onChange={() => toggleSelect(tc.id)}
                      className="mt-1"
                    />
                    <div className="min-w-0">
                      <div className="text-xs font-semibold truncate">{tc.name}</div>
                      <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500">
                        <span className="rounded bg-slate-100 dark:bg-slate-800 px-1.5 py-0.5">{tc.module}</span>
                        <span>{tc.category}</span>
                        {tc.durationMs > 0 && <span>{tc.durationMs}ms</span>}
                      </div>
                      {tc.errorMsg && (
                        <div className="mt-1 text-[11px] text-rose-500 font-mono line-clamp-2">{tc.errorMsg}</div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        tc.status === 'passed'
                          ? 'bg-emerald-500/15 text-emerald-500'
                          : tc.status === 'failed'
                          ? 'bg-rose-500/15 text-rose-500'
                          : 'bg-slate-500/15 text-slate-400'
                      }`}
                    >
                      {tc.status}
                    </span>
                    <button
                      onClick={() => handleRun([tc.id])}
                      disabled={busy}
                      title="Run or Rerun test"
                      className="rounded border border-slate-300 dark:border-slate-700 p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className="w-3 h-3" />
                    </button>
                    <button
                      onClick={() => setPreviewTest(tc)}
                      title="View generated Playwright code"
                      className="rounded border border-slate-300 dark:border-slate-700 p-1 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Code2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Code Preview + Live Runner Output */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
            <div className="text-xs font-bold mb-2">
              {previewTest ? `Spec Code: ${previewTest.name}` : 'Generated Spec Preview'}
            </div>
            <pre className="h-56 overflow-auto rounded bg-slate-950 text-slate-200 p-2.5 text-[11px] font-mono">
              {previewTest?.code || 'Click the code icon on any test case to inspect its Playwright Test source.'}
            </pre>
          </div>
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
            <div className="text-xs font-bold mb-2">Live Test Runner Console</div>
            <pre className="h-44 overflow-auto rounded bg-slate-950 text-emerald-300 p-2.5 text-[11px] font-mono">
              {liveLogs.join('') || 'Ready for test execution...'}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
};
