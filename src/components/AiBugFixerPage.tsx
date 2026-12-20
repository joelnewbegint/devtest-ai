import React, { useEffect, useState } from 'react';
import { CheckCircle2, RotateCcw, ShieldAlert, Sparkles, Wrench } from 'lucide-react';
import { apiFetch } from '../api';
import type { BugItem, FixProposal, Project } from '../types';

export const AiBugFixerPage: React.FC<{
  project: Project | null;
  bugs: BugItem[];
  onRefresh: () => Promise<void>;
  notify: (type: 'success' | 'error' | 'info' | 'warning', title: string, message?: string) => void;
}> = ({ project, bugs, onRefresh, notify }) => {
  const [fixes, setFixes] = useState<FixProposal[]>([]);
  const [selectedBugIds, setSelectedBugIds] = useState<string[]>([]);
  const [approvalFix, setApprovalFix] = useState<FixProposal | null>(null);
  const [busy, setBusy] = useState(false);

  const loadFixes = async () => {
    if (!project) return;
    const data = await apiFetch<FixProposal[]>(`/api/fixes?projectId=${project.id}`);
    setFixes(data);
  };

  useEffect(() => {
    loadFixes();
  }, [project?.id]);

  if (!project) return <div className="text-sm text-slate-500">Select a project first.</div>;

  const openBugs = bugs.filter((b) => b.status === 'open' || b.status === 'analyzing');

  const analyzeBug = async (bugId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/bugs/${bugId}/analyze`, { method: 'POST' });
      notify('success', 'Root cause analyzed', 'Review proposed diff below and approve before applying.');
      await Promise.all([loadFixes(), onRefresh()]);
    } catch (err) {
      notify('error', 'Analyze failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const analyzeSelected = async () => {
    setBusy(true);
    try {
      for (const id of selectedBugIds) {
        await apiFetch(`/api/bugs/${id}/analyze`, { method: 'POST' });
      }
      notify('success', `Analyzed ${selectedBugIds.length} bug(s)`);
      setSelectedBugIds([]);
      await Promise.all([loadFixes(), onRefresh()]);
    } catch (err) {
      notify('error', 'Batch analyze failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleApplyApproved = async (fix: FixProposal) => {
    setBusy(true);
    try {
      await apiFetch(`/api/fixes/${fix.id}/apply`, {
        method: 'POST',
        body: JSON.stringify({ approved: true }),
      });
      setApprovalFix(null);
      notify('success', 'Fix applied with backup', 'Run Retest & Verify to confirm resolution.');
      await Promise.all([loadFixes(), onRefresh()]);
    } catch (err) {
      notify('error', 'Apply failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRollback = async (fixId: string) => {
    setBusy(true);
    try {
      await apiFetch(`/api/fixes/${fixId}/rollback`, { method: 'POST' });
      notify('info', 'Rolled back to backup');
      await Promise.all([loadFixes(), onRefresh()]);
    } catch (err) {
      notify('error', 'Rollback failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRetest = async (fixId: string) => {
    setBusy(true);
    try {
      const res = await apiFetch<{ verified: boolean }>(`/api/fixes/${fixId}/retest`, { method: 'POST' });
      notify(
        res.verified ? 'success' : 'warning',
        res.verified ? 'Fix verified via Playwright retest!' : 'Issue still reproduced on retest'
      );
      await Promise.all([loadFixes(), onRefresh()]);
    } catch (err) {
      notify('error', 'Retest failed', String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold">AI-Powered Bug Fixer</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Workflow: Detect → Reproduce → Analyze → Root Cause → Propose → Review → Approve & Apply (with Backup) → Retest → Verify.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={analyzeSelected}
            disabled={busy || selectedBugIds.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <Sparkles className="w-3.5 h-3.5" /> Fix Selected ({selectedBugIds.length})
          </button>
          <button
            onClick={async () => {
              const applied = fixes.filter((f) => f.status === 'applied');
              for (const f of applied) await handleRetest(f.id);
            }}
            disabled={busy || !fixes.some((f) => f.status === 'applied')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 px-3 py-1.5 text-xs font-semibold text-white"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Retest Fixed Bugs
          </button>
        </div>
      </div>

      {/* Unanalyzed Open Bugs */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4">
        <h3 className="text-sm font-semibold mb-3">Open Bugs Ready for Analysis ({openBugs.length})</h3>
        {openBugs.length === 0 ? (
          <div className="text-xs text-slate-500">All detected bugs have proposals or are already fixed.</div>
        ) : (
          <div className="space-y-2">
            {openBugs.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 p-2.5">
                <label className="flex items-center gap-2.5 text-xs min-w-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedBugIds.includes(b.id)}
                    onChange={() =>
                      setSelectedBugIds((p) => (p.includes(b.id) ? p.filter((x) => x !== b.id) : [...p, b.id]))
                    }
                  />
                  <span className="font-mono font-bold text-indigo-500">{b.bugCode}</span>
                  <span className="font-semibold truncate">{b.title}</span>
                </label>
                <button
                  onClick={() => analyzeBug(b.id)}
                  disabled={busy}
                  className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-2.5 py-1 text-xs font-semibold text-white shrink-0"
                >
                  <Wrench className="w-3 h-3" /> Fix
                </button>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Proposed & Applied Fixes */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold">Fix Proposals & Verification History ({fixes.length})</h3>
        {fixes.map((fix) => (
          <div
            key={fix.id}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 p-4 space-y-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-mono font-bold text-indigo-500">{fix.id}</span>
                  <span className="rounded bg-slate-100 dark:bg-slate-800 px-2 py-0.5 font-mono">{fix.provider}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 font-semibold ${
                      fix.status === 'verified'
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : fix.status === 'applied'
                        ? 'bg-sky-500/15 text-sky-500'
                        : 'bg-amber-500/15 text-amber-500'
                    }`}
                  >
                    {fix.status}
                  </span>
                </div>
                <div className="text-xs font-mono text-slate-400 mt-1">{fix.filePath}</div>
                <p className="text-xs mt-1.5">
                  <strong>Root Cause:</strong> {fix.rootCause}
                </p>
                <p className="text-xs mt-0.5">
                  <strong>Proposed Change:</strong> {fix.explanation}
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                {fix.status === 'proposed' && fix.proposedCode !== fix.originalCode && (
                  <button
                    onClick={() => setApprovalFix(fix)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <ShieldAlert className="w-3.5 h-3.5" /> Review & Approve Fix
                  </button>
                )}
                {(fix.status === 'applied' || fix.status === 'verified') && fix.backupPath && (
                  <button
                    onClick={() => handleRollback(fix.id)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 text-amber-500 px-3 py-1.5 text-xs font-medium"
                  >
                    <RotateCcw className="w-3.5 h-3.5" /> Rollback
                  </button>
                )}
                {fix.status === 'applied' && (
                  <button
                    onClick={() => handleRetest(fix.id)}
                    disabled={busy}
                    className="inline-flex items-center gap-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" /> Retest & Verify
                  </button>
                )}
              </div>
            </div>

            <div>
              <div className="text-[11px] font-semibold text-slate-400 mb-1">Git Diff Preview</div>
              <pre className="max-h-56 overflow-auto rounded-lg bg-slate-950 text-slate-200 p-3 text-[11px] font-mono">
                {fix.diffText}
              </pre>
            </div>
          </div>
        ))}
      </div>

      {/* Explicit User Approval Modal */}
      {approvalFix && (
        <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <h4 className="text-base font-bold flex items-center gap-2">
              <ShieldAlert className="w-5 h-5 text-amber-500" /> Explicit Code Modification Approval
            </h4>
            <p className="text-xs text-slate-500 dark:text-slate-300">
              DevTest AI will back up <code className="font-mono">{approvalFix.filePath}</code> before writing the approved changes below.
            </p>
            <pre className="max-h-72 overflow-auto rounded-lg bg-slate-950 text-slate-200 p-3 text-[11px] font-mono">
              {approvalFix.diffText}
            </pre>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setApprovalFix(null)}
                className="rounded-lg border border-slate-300 dark:border-slate-700 px-4 py-1.5 text-xs"
              >
                Cancel
              </button>
              <button
                onClick={() => handleApplyApproved(approvalFix)}
                disabled={busy}
                className="rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-1.5 text-xs font-semibold text-white"
              >
                Approve & Apply Fix
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
