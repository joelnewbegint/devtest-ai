import React, { useEffect, useState } from 'react';
import { CheckCircle2, Cpu, RefreshCw, Save, Trash2, XCircle } from 'lucide-react';
import { apiFetch } from '../api';
import type { AppSettings, PlaywrightCliInfo, SystemTelemetry, ToolStatus } from '../types';

export const SettingsPage: React.FC<{
  telemetry: SystemTelemetry | null;
  tools: ToolStatus[];
  playwrightCli: PlaywrightCliInfo | null;
  onRefreshTools: () => Promise<void>;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ telemetry, tools, playwrightCli, onRefreshTools, notify }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    apiFetch<AppSettings>('/api/settings').then(setSettings);
  }, []);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setBusy(true);
    try {
      const updated = await apiFetch<AppSettings>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(settings),
      });
      setSettings(updated);
      notify('success', 'Settings saved');
    } catch (err) {
      notify('error', 'Failed to save settings', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePrune = async () => {
    await apiFetch('/api/artifacts/prune', { method: 'POST' });
    notify('info', 'Artifact retention cleanup complete');
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold">Settings, Linux Mint Optimization & Tool Capabilities</h2>
        <p className="text-xs text-slate-500 dark:text-slate-400">
          Hardware optimization for 16 GB RAM, Playwright CLI inspected commands, and optional external tool availability.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
        {/* Linux Mint Optimization Settings */}
        {settings && (
          <form
            onSubmit={handleSave}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3 text-xs"
          >
            <h3 className="text-sm font-bold flex items-center gap-2">
              <Cpu className="w-4 h-4 text-indigo-500" /> Resource & AI Configuration
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span>Max Parallel Browsers</span>
                <input
                  type="number"
                  min={1}
                  max={6}
                  value={settings.maxParallelBrowsers}
                  onChange={(e) => setSettings({ ...settings, maxParallelBrowsers: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span>Test Timeout (ms)</span>
                <input
                  type="number"
                  min={5000}
                  max={120000}
                  step={1000}
                  value={settings.testTimeoutMs}
                  onChange={(e) => setSettings({ ...settings, testTimeoutMs: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span>Artifact Retention (days)</span>
                <input
                  type="number"
                  min={1}
                  max={90}
                  value={settings.retentionDays}
                  onChange={(e) => setSettings({ ...settings, retentionDays: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span>Max Screenshots / Project</span>
                <input
                  type="number"
                  min={10}
                  max={1000}
                  value={settings.maxScreenshotsPerProject}
                  onChange={(e) => setSettings({ ...settings, maxScreenshotsPerProject: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span>Watcher Debounce (ms)</span>
                <input
                  type="number"
                  min={500}
                  max={15000}
                  step={500}
                  value={settings.debounceMs}
                  onChange={(e) => setSettings({ ...settings, debounceMs: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                />
              </label>
              <label className="space-y-1">
                <span>Max CPU Load Pause (%)</span>
                <input
                  type="number"
                  min={30}
                  max={100}
                  value={settings.maxCpuLoadPct}
                  onChange={(e) => setSettings({ ...settings, maxCpuLoadPct: Number(e.target.value) })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.lowResourceMode}
                  onChange={(e) => setSettings({ ...settings, lowResourceMode: e.target.checked })}
                />
                Low-Resource Mode
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.desktopNotifications}
                  onChange={(e) => setSettings({ ...settings, desktopNotifications: e.target.checked })}
                />
                Linux Desktop Notifications
              </label>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={settings.dailyCheckEnabled}
                  onChange={(e) => setSettings({ ...settings, dailyCheckEnabled: e.target.checked })}
                />
                Daily Health Check
              </label>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
              <label className="space-y-1">
                <span>AI Provider</span>
                <select
                  value={settings.aiProvider}
                  onChange={(e) => setSettings({ ...settings, aiProvider: e.target.value as AppSettings['aiProvider'] })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5"
                >
                  <option value="auto">Auto (Ollama → Rule-based)</option>
                  <option value="ollama">Local Ollama</option>
                  <option value="rule_based">Rule-based Diagnostics</option>
                </select>
              </label>
              <label className="space-y-1">
                <span>Ollama Endpoint</span>
                <input
                  value={settings.ollamaUrl}
                  onChange={(e) => setSettings({ ...settings, ollamaUrl: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span>Ollama Model</span>
                <input
                  value={settings.ollamaModel}
                  onChange={(e) => setSettings({ ...settings, ollamaModel: e.target.value })}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 font-mono"
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-2 pt-2">
              <button
                type="submit"
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3.5 py-2 font-semibold text-white"
              >
                <Save className="w-3.5 h-3.5" /> Save Settings
              </button>
              <button
                type="button"
                onClick={handlePrune}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-2"
              >
                <Trash2 className="w-3.5 h-3.5" /> Clean Old Artifacts
              </button>
            </div>
          </form>
        )}

        {/* System Telemetry */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold">Linux Mint System Telemetry</h3>
            <button
              onClick={onRefreshTools}
              className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-700 px-2 py-1"
            >
              <RefreshCw className="w-3 h-3" /> Refresh
            </button>
          </div>
          {telemetry && (
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded bg-slate-50 dark:bg-slate-950 p-2.5">
                <div className="text-slate-400">OS & Host</div>
                <div className="font-semibold mt-0.5">{telemetry.osRelease}</div>
                <div className="font-mono text-[11px] text-slate-400">{telemetry.hostname}</div>
              </div>
              <div className="rounded bg-slate-50 dark:bg-slate-950 p-2.5">
                <div className="text-slate-400">CPU & Load</div>
                <div className="font-semibold mt-0.5">{telemetry.cpuCores} Cores · Load {telemetry.loadAvg1m}</div>
                <div className="text-[11px] text-slate-400 truncate">{telemetry.cpuModel}</div>
              </div>
              <div className="rounded bg-slate-50 dark:bg-slate-950 p-2.5">
                <div className="text-slate-400">Memory (RAM)</div>
                <div className="font-semibold mt-0.5">
                  {telemetry.ramUsedGb} / {telemetry.ramTotalGb} GB ({telemetry.ramUsagePct}%)
                </div>
              </div>
              <div className="rounded bg-slate-50 dark:bg-slate-950 p-2.5">
                <div className="text-slate-400">GPU & Artifacts</div>
                <div className="font-semibold mt-0.5">{telemetry.gpuName || 'nvidia-smi unavailable'}</div>
                <div className="text-[11px] text-slate-400">Artifacts: {telemetry.artifactsSizeMb} MB</div>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Tool Availability Matrix */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
        <h3 className="text-sm font-bold">Testing Engines & Optional Tools Status</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 text-xs">
          {tools.map((t) => (
            <div key={t.id} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold">{t.name}</span>
                {t.installed ? (
                  <span className="inline-flex items-center gap-1 text-emerald-500 font-semibold">
                    <CheckCircle2 className="w-3.5 h-3.5" /> Installed {t.version ? `(${t.version})` : ''}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-amber-500 font-semibold">
                    <XCircle className="w-3.5 h-3.5" /> Not Installed
                  </span>
                )}
              </div>
              <div className="text-slate-500 dark:text-slate-400">{t.details}</div>
              {!t.installed && t.installHint && (
                <pre className="rounded bg-slate-950 text-slate-300 p-1.5 text-[10px] font-mono overflow-auto">
                  {t.installHint}
                </pre>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* Dynamically Inspected Playwright CLI Commands */}
      {playwrightCli && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold">
              Dynamically Inspected Playwright CLI Capabilities (v{playwrightCli.version})
            </h3>
            <span className="text-xs text-slate-400">{playwrightCli.commands.length} commands supported</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 text-xs">
            {Object.entries(playwrightCli.categories).map(([cat, cmds]) => (
              <div key={cat} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                <div className="font-bold text-indigo-500 mb-1.5">{cat}</div>
                <ul className="space-y-1 max-h-40 overflow-auto">
                  {cmds.map((c) => (
                    <li key={c.usage} className="font-mono text-[11px]">
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{c.name}</span>{' '}
                      <span className="text-slate-500">— {c.description}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
