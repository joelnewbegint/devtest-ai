import React, { useEffect, useState } from 'react';
import {
  Camera,
  ExternalLink,
  Globe,
  Play,
  RefreshCw,
  RotateCcw,
  RotateCw,
  Square,
  Terminal,
  Video,
  WifiOff,
} from 'lucide-react';
import { apiFetch, getSocket } from '../api';
import type { BrowserSession, Project } from '../types';

export const LiveBrowserPage: React.FC<{
  project: Project | null;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, notify }) => {
  const [sessions, setSessions] = useState<BrowserSession[]>([]);
  const [sessionName, setSessionName] = useState('default');
  const [browserEngine, setBrowserEngine] = useState<'chromium' | 'firefox' | 'webkit'>('chromium');
  const [urlInput, setUrlInput] = useState(project?.url || 'http://127.0.0.1:4180');
  const [cmdName, setCmdName] = useState('click');
  const [cmdArgs, setCmdArgs] = useState('');
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadSessions = async () => {
    try {
      const data = await apiFetch<BrowserSession[]>('/api/browser/sessions');
      setSessions(data);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (project?.url) setUrlInput(project.url);
  }, [project?.url]);

  useEffect(() => {
    loadSessions();
    const socket = getSocket();
    const onState = (next: BrowserSession) => {
      setSessions((prev) => {
        const idx = prev.findIndex((s) => s.session === next.session);
        if (idx === -1) return [...prev, next];
        const copy = [...prev];
        copy[idx] = next;
        return copy;
      });
    };
    socket.on('browser:state', onState);
    return () => {
      socket.off('browser:state', onState);
    };
  }, []);

  const current = sessions.find((s) => s.session === sessionName) || sessions[0];

  const handleStart = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/browser/start', {
        method: 'POST',
        body: JSON.stringify({ session: sessionName, url: urlInput, browser: browserEngine }),
      });
      notify('success', 'Browser session started', `${browserEngine} (${sessionName})`);
    } catch (err) {
      notify('error', 'Browser launch failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleStop = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/browser/stop', { method: 'POST', body: JSON.stringify({ session: sessionName }) });
      notify('info', 'Browser session closed');
    } catch (err) {
      notify('error', 'Close failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const runAction = async (command: string, args: string[] = []) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ ok: boolean; output: string }>('/api/browser/action', {
        method: 'POST',
        body: JSON.stringify({ session: sessionName, command, args }),
      });
      if (!res.ok) notify('warning', `Command ${command} returned warning`, res.output);
    } catch (err) {
      notify('error', `Action ${command} failed`, String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRefreshPreview = async () => {
    try {
      await apiFetch('/api/browser/refresh-telemetry', {
        method: 'POST',
        body: JSON.stringify({ session: sessionName }),
      });
    } catch (err) {
      notify('error', 'Refresh telemetry failed', String(err));
    }
  };

  const handleNativeDashboard = async () => {
    try {
      const res = await apiFetch<{ running: boolean; message: string }>('/api/browser/native-dashboard', {
        method: 'POST',
      });
      notify('info', 'Playwright Dashboard', res.message);
    } catch (err) {
      notify('error', 'Failed to open Playwright dashboard', String(err));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">Live Browser Monitoring (Playwright CLI)</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Real browser session controlled via <code className="font-mono">playwright-cli</code> with live screenshot preview, console, and network telemetry.
          </p>
        </div>
        <button
          onClick={handleNativeDashboard}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-100 dark:hover:bg-slate-800"
        >
          <ExternalLink className="w-3.5 h-3.5" /> Launch Native Playwright Dashboard
        </button>
      </div>

      {/* Control Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3 flex flex-wrap items-center gap-2">
        <input
          value={sessionName}
          onChange={(e) => setSessionName(e.target.value)}
          placeholder="Session ID"
          aria-label="Browser session ID"
          className="w-28 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
        />
        <select
          value={browserEngine}
          onChange={(e) => setBrowserEngine(e.target.value as 'chromium' | 'firefox' | 'webkit')}
          aria-label="Browser engine"
          className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs"
        >
          <option value="chromium">Chromium / Chrome</option>
          <option value="firefox">Firefox</option>
          <option value="webkit">WebKit</option>
        </select>

        {current?.active ? (
          <button
            onClick={handleStop}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-lg bg-rose-600 hover:bg-rose-500 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Square className="w-3.5 h-3.5" /> Stop Browser
          </button>
        ) : (
          <button
            onClick={handleStart}
            disabled={busy}
            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Play className="w-3.5 h-3.5" /> Start Browser
          </button>
        )}

        <div className="flex-1 min-w-[220px] flex items-center gap-1.5">
          <input
            value={urlInput}
            onChange={(e) => setUrlInput(e.target.value)}
            placeholder="https://..."
            aria-label="Target URL"
            className="flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
          />
          <button
            onClick={() => runAction('goto', [urlInput])}
            disabled={!current?.active || busy}
            className="rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white"
          >
            Go
          </button>
        </div>

        <button
          onClick={() => runAction('go-back')}
          disabled={!current?.active || busy}
          title="Back"
          className="rounded-lg border border-slate-300 dark:border-slate-700 p-1.5 disabled:opacity-40"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => runAction('go-forward')}
          disabled={!current?.active || busy}
          title="Forward"
          className="rounded-lg border border-slate-300 dark:border-slate-700 p-1.5 disabled:opacity-40"
        >
          <RotateCw className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={() => runAction('reload')}
          disabled={!current?.active || busy}
          title="Reload"
          className="rounded-lg border border-slate-300 dark:border-slate-700 p-1.5 disabled:opacity-40"
        >
          <RefreshCw className="w-3.5 h-3.5" />
        </button>
        <button
          onClick={handleRefreshPreview}
          disabled={!current?.active || busy}
          className="inline-flex items-center gap-1 rounded-lg border border-slate-300 dark:border-slate-700 px-2.5 py-1.5 text-xs disabled:opacity-40"
        >
          <Camera className="w-3.5 h-3.5" /> Capture
        </button>
        <button
          onClick={() => runAction(current?.recordingVideo ? 'video-stop' : 'video-start')}
          disabled={!current?.active || busy}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium disabled:opacity-40 ${
            current?.recordingVideo
              ? 'bg-rose-600 text-white'
              : 'border border-slate-300 dark:border-slate-700'
          }`}
        >
          <Video className="w-3.5 h-3.5" /> {current?.recordingVideo ? 'Stop Video' : 'Record Video'}
        </button>
        <button
          onClick={async () => {
            const next = !offline;
            await runAction('network-state-set', [next ? 'offline' : 'online']);
            setOffline(next);
          }}
          disabled={!current?.active || busy}
          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs disabled:opacity-40 ${
            offline ? 'bg-amber-600 text-white' : 'border border-slate-300 dark:border-slate-700'
          }`}
        >
          <WifiOff className="w-3.5 h-3.5" /> {offline ? 'Offline' : 'Online'}
        </button>
      </div>

      {/* Main Grid: Preview + Interactive Command Runner */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden">
          <div className="flex items-center justify-between px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 text-xs">
            <div className="flex items-center gap-2">
              <Globe className="w-3.5 h-3.5 text-indigo-500" />
              <span className="font-mono truncate max-w-md">{current?.currentUrl || 'Not connected'}</span>
            </div>
            <span className="text-slate-400">{current?.currentStep || 'Idle'}</span>
          </div>

          <div className="bg-slate-950 min-h-[360px] flex items-center justify-center p-3">
            {current?.lastScreenshotUrl ? (
              <img
                src={`${current.lastScreenshotUrl}?t=${encodeURIComponent(current.currentStep)}`}
                alt="Live browser viewport preview"
                className="max-h-[460px] rounded-lg border border-slate-800 shadow-xl object-contain"
              />
            ) : (
              <div className="text-center text-slate-400 text-xs space-y-2">
                <Globe className="w-8 h-8 mx-auto opacity-40" />
                <div>Click Start Browser to launch Playwright CLI and capture live viewport previews.</div>
              </div>
            )}
          </div>

          {/* Interactive Playwright CLI Action Bar */}
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-2">
            <select
              value={cmdName}
              onChange={(e) => setCmdName(e.target.value)}
              className="rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-1.5 text-xs font-mono"
            >
              <option value="snapshot">snapshot</option>
              <option value="click">click &lt;ref/sel&gt;</option>
              <option value="fill">fill &lt;ref&gt; &lt;text&gt;</option>
              <option value="type">type &lt;text&gt;</option>
              <option value="press">press &lt;key&gt;</option>
              <option value="hover">hover &lt;ref&gt;</option>
              <option value="select">select &lt;ref&gt; &lt;val&gt;</option>
              <option value="resize">resize &lt;w&gt; &lt;h&gt;</option>
              <option value="eval">eval &lt;js&gt;</option>
              <option value="cookie-list">cookie-list</option>
              <option value="localstorage-list">localstorage-list</option>
              <option value="tracing-start">tracing-start</option>
              <option value="tracing-stop">tracing-stop</option>
            </select>
            <input
              value={cmdArgs}
              onChange={(e) => setCmdArgs(e.target.value)}
              placeholder='Arguments (e.g. e12 or 390 844 or "document.title")'
              className="flex-1 min-w-[200px] rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-1.5 text-xs font-mono"
            />
            <button
              onClick={() => {
                const parsed = cmdArgs.match(/(?:[^\s"]+|"[^"]*")+/g)?.map((s) => s.replace(/^"|"$/g, '')) || [];
                runAction(cmdName, parsed);
              }}
              disabled={!current?.active || busy}
              className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white"
            >
              <Terminal className="w-3.5 h-3.5" /> Execute
            </button>
          </div>
        </div>

        {/* Telemetry Panels */}
        <div className="space-y-4">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Console Output ({current?.consoleLogs.length || 0})
            </h3>
            <pre className="h-32 overflow-auto rounded bg-slate-950 text-slate-200 p-2 text-[11px] font-mono">
              {current?.consoleLogs.join('\n') || 'No console messages captured.'}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Network Activity ({current?.networkRequests.length || 0})
            </h3>
            <pre className="h-32 overflow-auto rounded bg-slate-950 text-slate-200 p-2 text-[11px] font-mono">
              {current?.networkRequests.join('\n') || 'No network requests recorded.'}
            </pre>
          </div>

          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 mb-2">
              Real-Time Execution Logs
            </h3>
            <div className="h-44 overflow-auto space-y-1.5 text-[11px] font-mono">
              {(current?.executionLogs || []).map((l, i) => (
                <div key={i} className="rounded bg-slate-100 dark:bg-slate-950 p-1.5">
                  <div className={l.ok ? 'text-emerald-500' : 'text-rose-500'}>$ {l.command}</div>
                  {l.output && <div className="text-slate-500 dark:text-slate-400 truncate">{l.output}</div>}
                </div>
              ))}
              {!current?.executionLogs.length && <div className="text-slate-500">No commands run yet.</div>}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
