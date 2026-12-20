import React, { useState } from 'react';
import {
  FolderOpen,
  Play,
  Plus,
  Search,
  Server,
  Square,
  Trash2,
  Wand2,
  Check,
  Terminal,
} from 'lucide-react';
import { apiFetch } from '../api';
import type { Project } from '../types';

export const ProjectManagerPage: React.FC<{
  projects: Project[];
  activeProjectId: string;
  onSelectProject: (id: string) => void;
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ projects, activeProjectId, onSelectProject, onRefresh, notify }) => {
  const [name, setName] = useState('');
  const [url, setUrl] = useState('http://127.0.0.1:4180');
  const [directory, setDirectory] = useState('');
  const [framework, setFramework] = useState('');
  const [packageManager, setPackageManager] = useState('npm');
  const [frontendCmd, setFrontendCmd] = useState('');
  const [backendCmd, setBackendCmd] = useState('');
  const [authLoginUrl, setAuthLoginUrl] = useState('');
  const [authUsername, setAuthUsername] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authRole, setAuthRole] = useState('user');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [dirBrowserOpen, setDirBrowserOpen] = useState(false);
  const [browseData, setBrowseData] = useState<{
    current: string;
    parent: string;
    entries: Array<{ name: string; path: string; isProject: boolean }>;
  } | null>(null);
  const [logsProject, setLogsProject] = useState<string | null>(null);
  const [logsData, setLogsData] = useState<{ frontend: string[]; backend: string[] }>({
    frontend: [],
    backend: [],
  });

  const openDirBrowser = async (dir?: string) => {
    try {
      const data = await apiFetch<typeof browseData>(`/api/fs/browse${dir ? `?dir=${encodeURIComponent(dir)}` : ''}`);
      setBrowseData(data);
      setDirBrowserOpen(true);
    } catch (err) {
      notify('error', 'Failed to browse directory', String(err));
    }
  };

  const detectStack = async (dir: string) => {
    if (!dir.trim()) return;
    try {
      const res = await apiFetch<{
        framework: string;
        packageManager: string;
        suggestedFrontendCmd: string;
        suggestedBackendCmd: string;
      }>('/api/projects/detect', { method: 'POST', body: JSON.stringify({ directory: dir }) });
      setFramework(res.framework);
      setPackageManager(res.packageManager);
      if (res.suggestedFrontendCmd) setFrontendCmd(res.suggestedFrontendCmd);
      if (res.suggestedBackendCmd) setBackendCmd(res.suggestedBackendCmd);
      notify('info', 'Stack detected', `${res.framework} (${res.packageManager})`);
    } catch (err) {
      notify('error', 'Detection failed', String(err));
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !url.trim()) {
      notify('warning', 'Missing fields', 'Project name and URL are required.');
      return;
    }
    setBusy(true);
    try {
      const payload = {
        name,
        url,
        directory,
        framework,
        packageManager,
        frontendCmd,
        backendCmd,
        authConfig: {
          loginUrl: authLoginUrl,
          username: authUsername,
          password: authPassword,
          role: authRole,
        },
      };
      if (editingId) {
        await apiFetch(`/api/projects/${editingId}`, { method: 'PUT', body: JSON.stringify(payload) });
        notify('success', 'Project updated', name);
      } else {
        const created = await apiFetch<Project>('/api/projects', { method: 'POST', body: JSON.stringify(payload) });
        onSelectProject(created.id);
        notify('success', 'Project added', created.name);
      }
      resetForm();
      await onRefresh();
    } catch (err) {
      notify('error', 'Save failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setUrl('http://127.0.0.1:4190');
    setDirectory('');
    setFramework('');
    setPackageManager('npm');
    setFrontendCmd('');
    setBackendCmd('');
    setAuthLoginUrl('');
    setAuthUsername('');
    setAuthPassword('');
    setAuthRole('user');
  };

  const loadEdit = (p: Project) => {
    setEditingId(p.id);
    setName(p.name);
    setUrl(p.url);
    setDirectory(p.directory);
    setFramework(p.framework);
    setPackageManager(p.packageManager);
    setFrontendCmd(p.frontendCmd);
    setBackendCmd(p.backendCmd);
    setAuthLoginUrl(p.authConfig?.loginUrl || '');
    setAuthUsername(p.authConfig?.username || '');
    setAuthPassword('');
    setAuthRole(p.authConfig?.role || 'user');
  };

  const handleStartServer = async (id: string) => {
    try {
      await apiFetch(`/api/projects/${id}/server/start`, { method: 'POST', body: JSON.stringify({ target: 'all' }) });
      notify('success', 'Development server started');
      await onRefresh();
    } catch (err) {
      notify('error', 'Start server failed', String(err));
    }
  };

  const handleStopServer = async (id: string) => {
    try {
      await apiFetch(`/api/projects/${id}/server/stop`, { method: 'POST', body: JSON.stringify({ target: 'all' }) });
      notify('info', 'Development server stopped');
      await onRefresh();
    } catch (err) {
      notify('error', 'Stop server failed', String(err));
    }
  };

  const handleViewLogs = async (id: string) => {
    try {
      const data = await apiFetch<{ frontend: string[]; backend: string[] }>(`/api/projects/${id}/server/logs`);
      setLogsData(data);
      setLogsProject(id);
    } catch (err) {
      notify('error', 'Failed to fetch logs', String(err));
    }
  };

  const handleRemove = async (p: Project) => {
    try {
      await apiFetch(`/api/projects/${p.id}`, { method: 'DELETE' });
      notify('info', 'Project removed from dashboard', 'Source code files on disk were preserved.');
      await onRefresh();
    } catch (err) {
      notify('error', 'Remove failed', String(err));
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Project Manager</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Connect any local or deployed web app (React, Next.js, Vue, Angular, Laravel, Express, Flask, Django, Static/PWA). Removing a project never touches its source files.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Add / Edit Project Form */}
        <form
          onSubmit={handleSubmit}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold">{editingId ? 'Edit Project' : 'Add New Project'}</h3>
            {editingId && (
              <button type="button" onClick={resetForm} className="text-xs text-indigo-500 hover:underline">
                Cancel Edit
              </button>
            )}
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Project Name *</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Demo Shop App"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Application URL *</label>
            <input
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="http://127.0.0.1:4190"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
              required
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Local Directory (optional)</label>
            <div className="flex gap-1.5">
              <input
                value={directory}
                onChange={(e) => setDirectory(e.target.value)}
                placeholder="/path/to/your/project"
                className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
              />
              <button
                type="button"
                onClick={() => openDirBrowser(directory || undefined)}
                title="Browse directory"
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <FolderOpen className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => detectStack(directory)}
                title="Auto-detect framework"
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <Wand2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-medium mb-1">Framework</label>
              <input
                value={framework}
                onChange={(e) => setFramework(e.target.value)}
                placeholder="React / Express / Flask"
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Package Manager</label>
              <select
                value={packageManager}
                onChange={(e) => setPackageManager(e.target.value)}
                className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
              >
                <option value="npm">npm</option>
                <option value="pnpm">pnpm</option>
                <option value="yarn">yarn</option>
                <option value="bun">bun</option>
                <option value="pip">pip / Python</option>
                <option value="composer">composer / PHP</option>
                <option value="static">static</option>
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Frontend Startup Command</label>
            <input
              value={frontendCmd}
              onChange={(e) => setFrontendCmd(e.target.value)}
              placeholder="npm run dev"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
            />
          </div>

          <div>
            <label className="block text-xs font-medium mb-1">Backend Startup Command</label>
            <input
              value={backendCmd}
              onChange={(e) => setBackendCmd(e.target.value)}
              placeholder="node server.js"
              className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
            />
          </div>

          <div className="border-t border-slate-200 dark:border-slate-800 pt-2">
            <div className="text-xs font-semibold mb-2 text-slate-600 dark:text-slate-300">
              Isolated Test Account (Masked in Logs)
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input
                value={authLoginUrl}
                onChange={(e) => setAuthLoginUrl(e.target.value)}
                placeholder="Login URL (optional)"
                className="col-span-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
              />
              <input
                value={authUsername}
                onChange={(e) => setAuthUsername(e.target.value)}
                placeholder="Test username/email"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
              <input
                type="password"
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Test password"
                className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={busy}
            className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 px-4 py-2 text-xs font-semibold text-white"
          >
            <Plus className="w-4 h-4" />
            {editingId ? 'Save Project Configuration' : 'Add Project'}
          </button>
        </form>

        {/* Project Cards */}
        <div className="xl:col-span-2 space-y-3">
          {projects.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
              No projects registered yet. Add one on the left to start testing.
            </div>
          ) : (
            projects.map((p) => {
              const isActive = p.id === activeProjectId;
              const running = p.serverStatus?.frontendRunning || p.serverStatus?.backendRunning;
              return (
                <div
                  key={p.id}
                  className={`rounded-xl border p-4 transition ${
                    isActive
                      ? 'border-indigo-500 bg-indigo-50/40 dark:bg-indigo-950/20'
                      : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-bold text-sm">{p.name}</h4>
                        <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-medium">
                          {p.framework}
                        </span>
                        <span className="rounded-full bg-slate-100 dark:bg-slate-800 px-2 py-0.5 text-[11px] font-mono">
                          {p.packageManager}
                        </span>
                        {running && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 text-emerald-500 px-2 py-0.5 text-[11px] font-semibold">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            Server Running
                          </span>
                        )}
                      </div>
                      <div className="text-xs font-mono text-indigo-500 mt-1">{p.url}</div>
                      {p.directory && <div className="text-xs font-mono text-slate-500 mt-0.5">{p.directory}</div>}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={() => onSelectProject(p.id)}
                        className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium ${
                          isActive
                            ? 'bg-indigo-600 text-white'
                            : 'border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
                        }`}
                      >
                        <Check className="w-3.5 h-3.5" />
                        {isActive ? 'Selected' : 'Select'}
                      </button>

                      {p.directory && (p.frontendCmd || p.backendCmd) && (
                        <>
                          {running ? (
                            <button
                              onClick={() => handleStopServer(p.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 hover:bg-rose-500 text-white px-2.5 py-1.5 text-xs font-medium"
                            >
                              <Square className="w-3 h-3" /> Stop
                            </button>
                          ) : (
                            <button
                              onClick={() => handleStartServer(p.id)}
                              className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white px-2.5 py-1.5 text-xs font-medium"
                            >
                              <Play className="w-3 h-3" /> Start
                            </button>
                          )}
                          <button
                            onClick={() => handleViewLogs(p.id)}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                          >
                            <Terminal className="w-3.5 h-3.5" /> Logs
                          </button>
                        </>
                      )}

                      <button
                        onClick={() => loadEdit(p)}
                        className="rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        Edit
                      </button>
                      <button
                        onClick={() => handleRemove(p)}
                        aria-label={`Remove ${p.name}`}
                        className="rounded-lg border border-rose-500/30 text-rose-500 px-2 py-1.5 text-xs hover:bg-rose-500/10"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Directory Picker Modal */}
      {dirBrowserOpen && browseData && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold flex items-center gap-2">
                <Search className="w-4 h-4 text-indigo-500" /> Select Project Directory
              </h4>
              <button onClick={() => setDirBrowserOpen(false)} className="text-xs text-slate-400 hover:text-white">
                Close
              </button>
            </div>
            <div className="text-xs font-mono bg-slate-100 dark:bg-slate-950 p-2 rounded flex items-center justify-between gap-2">
              <span className="truncate">{browseData.current}</span>
              <button
                type="button"
                onClick={() => openDirBrowser(browseData.parent)}
                className="text-indigo-500 hover:underline shrink-0"
              >
                Up ..
              </button>
            </div>
            <div className="max-h-64 overflow-auto divide-y divide-slate-200 dark:divide-slate-800">
              {browseData.entries.map((e) => (
                <div key={e.path} className="flex items-center justify-between py-2 text-xs">
                  <button
                    type="button"
                    onClick={() => openDirBrowser(e.path)}
                    className="flex items-center gap-2 text-left hover:text-indigo-500"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-amber-500" />
                    <span>{e.name}</span>
                    {e.isProject && (
                      <span className="rounded bg-emerald-500/15 text-emerald-500 px-1.5 py-0.5 text-[10px]">
                        Project
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDirectory(e.path);
                      setDirBrowserOpen(false);
                      detectStack(e.path);
                    }}
                    className="rounded bg-indigo-600 text-white px-2 py-1 text-[11px]"
                  >
                    Choose
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Server Logs Modal */}
      {logsProject && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold flex items-center gap-2">
                <Server className="w-4 h-4 text-emerald-500" /> Server Process Logs
              </h4>
              <button onClick={() => setLogsProject(null)} className="text-xs text-slate-400 hover:text-white">
                Close
              </button>
            </div>
            <pre className="h-72 overflow-auto rounded-lg bg-slate-950 text-slate-200 p-3 text-[11px] font-mono">
              {[...logsData.backend.map((l) => `[BE] ${l}`), ...logsData.frontend.map((l) => `[FE] ${l}`)].join('\n') ||
                'No server output captured yet.'}
            </pre>
          </div>
        </div>
      )}
    </div>
  );
};
