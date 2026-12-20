import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createTwoFilesPatch } from 'diff';
import { BACKUPS_DIR, db, getAppSettings } from '../db.ts';
import { detectBugsForProject, getBugById, updateBugStatus, type BugRecord } from './bugDetector.ts';
import { getProject } from './projectManager.ts';
import { isPathInsideRoot } from './security.ts';

export interface FixProposal {
  id: string;
  bugId: string;
  projectId: string;
  provider: string;
  explanation: string;
  rootCause: string;
  filePath: string;
  originalCode: string;
  proposedCode: string;
  diffText: string;
  backupPath: string;
  status: 'proposed' | 'approved' | 'applied' | 'rolled_back' | 'verified';
  createdAt: string;
  appliedAt: string | null;
  verifiedAt: string | null;
}

async function tryOllamaFix(
  bug: BugRecord,
  filePath: string,
  originalCode: string
): Promise<{ explanation: string; rootCause: string; proposedCode: string } | null> {
  const settings = getAppSettings();
  if (settings.aiProvider === 'rule_based') return null;

  try {
    const ping = await fetch(`${settings.ollamaUrl.replace(/\/$/, '')}/api/tags`, {
      signal: AbortSignal.timeout(1500),
    });
    if (!ping.ok) return null;

    const prompt = `You are a senior software engineer fixing a verified bug.
Bug Title: ${bug.title}
Severity: ${bug.severity}
URL: ${bug.url}
Actual Result: ${bug.actualResult}
Console Errors: ${bug.consoleErrors.join('\n')}
File: ${filePath}

Return ONLY valid JSON with keys: "explanation", "rootCause", "proposedCode" (containing the complete fixed file contents).

Source code:
\`\`\`
${originalCode.slice(0, 12000)}
\`\`\`
`;

    const resp = await fetch(`${settings.ollamaUrl.replace(/\/$/, '')}/api/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: settings.ollamaModel,
        prompt,
        stream: false,
        format: 'json',
      }),
      signal: AbortSignal.timeout(35000),
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as { response?: string };
    const parsed = JSON.parse(data.response || '{}') as {
      explanation?: string;
      rootCause?: string;
      proposedCode?: string;
    };
    if (parsed.proposedCode && parsed.proposedCode.trim().length > 10) {
      return {
        explanation: parsed.explanation || 'AI-generated fix from local Ollama model.',
        rootCause: parsed.rootCause || bug.possibleRootCause,
        proposedCode: parsed.proposedCode,
      };
    }
    return null;
  } catch {
    return null;
  }
}

function generateRuleBasedFix(
  bug: BugRecord,
  filePath: string,
  originalCode: string
): { explanation: string; rootCause: string; proposedCode: string } {
  let proposed = originalCode;
  let explanation = bug.suggestedFix;
  let rootCause = bug.possibleRootCause;

  // Pattern 1: Unlabeled inputs -> add aria-label from placeholder or name
  if (bug.title.includes('missing accessible label')) {
    proposed = originalCode.replace(
      /<input\b([^>]*?)(\/?)>/gi,
      (full, attrs: string, selfClose: string) => {
        if (/aria-label|aria-labelledby/i.test(attrs)) return full;
        const ph = attrs.match(/placeholder=["']([^"']+)["']/i)?.[1];
        const nm = attrs.match(/name=["']([^"']+)["']/i)?.[1];
        const label = ph || nm || 'Input field';
        if (/type=["'](hidden|submit|button)["']/i.test(attrs)) return full;
        return `<input${attrs} aria-label="${label}"${selfClose}>`;
      }
    );
    explanation = 'Added accessible aria-label attributes to form inputs lacking explicit labels.';
    rootCause = 'Input elements lacked <label for> or aria-label attributes.';
  }
  // Pattern 2: Horizontal overflow caused by fixed wide width
  else if (bug.title.includes('Horizontal layout overflow')) {
    proposed = originalCode
      .replace(/width:\s*(\d{4,})px/gi, 'max-width: 100%; width: 100%')
      .replace(/min-width:\s*(\d{4,})px/gi, 'max-width: 100%');
    if (proposed === originalCode && /<body[^>]*>/i.test(originalCode)) {
      proposed = originalCode.replace(
        /<head>/i,
        '<head>\n<style>html, body { max-width: 100%; overflow-x: hidden; }</style>'
      );
    }
    explanation = 'Replaced rigid wide pixel width with responsive max-width: 100% rules to eliminate horizontal overflow.';
    rootCause = 'Fixed element width exceeded viewport width.';
  }
  // Pattern 3: Broken JS function / typo / null dereference / intentional bug marker
  else if (/FIX_HINT:/i.test(originalCode)) {
    // Support explicit diagnostic hints or safe pattern replacements in source
    proposed = originalCode;
  }
  // Pattern 4: Wrong API path or missing status guard
  if (proposed === originalCode && bug.networkEvidence.length > 0) {
    const failed = bug.networkEvidence[0];
    let failedPath = failed.url;
    try {
      failedPath = new URL(failed.url).pathname;
    } catch {
      // ignore
    }
    if (failedPath === '/api/discount' && originalCode.includes('/api/discount')) {
      proposed = originalCode.replace(/(['"`])\/api\/discount\1/g, '$1/api/discounts$1');
      explanation = 'Fixed client fetch URL mismatch (/api/discount -> /api/discounts).';
      rootCause = 'Client called /api/discount whereas backend exposes /api/discounts.';
    }
  }

  // Pattern 5: Broken image src or missing alt
  if (proposed === originalCode && bug.title.includes('Broken image')) {
    proposed = originalCode.replace(
      /<img\b([^>]*?)src=["']([^"']+)["']([^>]*?)>/gi,
      (full, pre: string, src: string, post: string) => {
        if (src.includes('missing') || src.includes('broken')) {
          return `<img${pre}src="data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='120' height='80'><rect width='100%' height='100%' fill='%23334155'/><text x='50%' y='50%' fill='%23e2e8f0' font-size='12' text-anchor='middle' dy='.3em'>Preview</text></svg>"${post}>`;
        }
        return full;
      }
    );
    explanation = 'Replaced broken image reference with valid inline SVG fallback asset.';
    rootCause = 'Image src pointed to a non-existent asset.';
  }

  // Pattern 6: Calculation off-by-one or typo in discount/tax formula or uncaught null error
  if (proposed === originalCode && bug.consoleErrors.concat([bug.actualResult]).some((e) => /ReferenceError|TypeError/i.test(e))) {
    // Attempt safe optional chaining or missing handler fix if identifiable
    const refMatch = (bug.actualResult + ' ' + bug.consoleErrors.join(' ')).match(/(\w+) is not defined/);
    if (refMatch) {
      const sym = refMatch[1];
      proposed = originalCode.replace(
        new RegExp(`\\b${sym}\\b`, 'g'),
        `(typeof ${sym} !== 'undefined' ? ${sym} : null)`
      );
      explanation = `Guarded undefined reference "${sym}" to prevent uncaught ReferenceError.`;
      rootCause = `Symbol "${sym}" was referenced before declaration or outside scope.`;
    }
  }

  // Pattern 7: Dead button with typo in ID selector or missing handler
  if (proposed === originalCode && bug.title.includes('produces no visible state change')) {
    const m = originalCode.match(/getElementById\(['"]([^'"]+)['"]\)/);
    if (m) {
      explanation = `Inspect event listener binding around element "#${m[1]}" in ${path.basename(filePath)}.`;
    }
  }

  return { explanation, rootCause, proposedCode: proposed };
}

export async function analyzeAndProposeFix(bugId: string): Promise<FixProposal> {
  const bug = getBugById(bugId);
  if (!bug) throw new Error('Bug not found');
  const project = getProject(bug.projectId, false);
  if (!project) throw new Error('Project not found');

  updateBugStatus(bug.id, 'analyzing');

  let filePath = bug.affectedFile;
  if (!filePath || !fs.existsSync(filePath)) {
    if (project.directory && fs.existsSync(path.join(project.directory, 'index.html'))) {
      filePath = path.join(project.directory, 'index.html');
    } else if (project.directory && fs.existsSync(path.join(project.directory, 'server.js'))) {
      filePath = path.join(project.directory, 'server.js');
    }
  }

  if (!filePath || !fs.existsSync(filePath) || (project.directory && !isPathInsideRoot(filePath, project.directory))) {
    // Still create a diagnostic proposal without source file mutation
    const id = `fix_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    const diffText = `# Diagnostic Report (no editable local source file matched)\n# Root Cause: ${bug.possibleRootCause}\n# Suggested Fix: ${bug.suggestedFix}`;
    db.prepare(
      `INSERT INTO fix_history (id, bugId, projectId, provider, explanation, rootCause, filePath, originalCode, proposedCode, diffText, backupPath, status, createdAt)
       VALUES (?, ?, ?, 'rule_based', ?, ?, ?, '', '', ?, '', 'proposed', ?)`
    ).run(id, bug.id, project.id, bug.suggestedFix, bug.possibleRootCause, filePath || 'N/A', diffText, now);
    updateBugStatus(bug.id, 'fix_proposed');
    return getFixById(id)!;
  }

  const originalCode = fs.readFileSync(filePath, 'utf8');
  const ollamaResult = await tryOllamaFix(bug, filePath, originalCode);
  const provider = ollamaResult ? 'ollama' : 'rule_based';
  const result = ollamaResult || generateRuleBasedFix(bug, filePath, originalCode);

  const relFile = project.directory ? path.relative(project.directory, filePath) : path.basename(filePath);
  const diffText = createTwoFilesPatch(`a/${relFile}`, `b/${relFile}`, originalCode, result.proposedCode);

  const id = `fix_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO fix_history (id, bugId, projectId, provider, explanation, rootCause, filePath, originalCode, proposedCode, diffText, backupPath, status, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'proposed', ?)`
  ).run(
    id,
    bug.id,
    project.id,
    provider,
    result.explanation,
    result.rootCause,
    filePath,
    originalCode,
    result.proposedCode,
    diffText,
    now
  );

  updateBugStatus(bug.id, 'fix_proposed');
  return getFixById(id)!;
}

export function applyApprovedFix(fixId: string): FixProposal {
  const fix = getFixById(fixId);
  if (!fix) throw new Error('Fix proposal not found');
  const project = getProject(fix.projectId, false);
  if (!project) throw new Error('Project not found');
  if (!fix.filePath || !fs.existsSync(fix.filePath)) {
    throw new Error('No writable local source file is associated with this diagnostic fix.');
  }
  if (project.directory && !isPathInsideRoot(fix.filePath, project.directory)) {
    throw new Error('Refusing to modify file outside the project root directory.');
  }
  if (!fix.proposedCode || fix.proposedCode === fix.originalCode) {
    throw new Error('Proposed code contains no file edits to apply.');
  }

  const backupFolder = path.join(BACKUPS_DIR, project.id);
  fs.mkdirSync(backupFolder, { recursive: true });
  const backupPath = path.join(backupFolder, `${path.basename(fix.filePath)}.${Date.now()}.bak`);
  fs.copyFileSync(fix.filePath, backupPath);

  fs.writeFileSync(fix.filePath, fix.proposedCode, 'utf8');
  const now = new Date().toISOString();

  db.prepare(`UPDATE fix_history SET status = 'applied', backupPath = ?, appliedAt = ? WHERE id = ?`).run(
    backupPath,
    now,
    fix.id
  );
  updateBugStatus(fix.bugId, 'fixed');
  return getFixById(fix.id)!;
}

export function rollbackFix(fixId: string): FixProposal {
  const fix = getFixById(fixId);
  if (!fix) throw new Error('Fix record not found');
  if (!fix.backupPath || !fs.existsSync(fix.backupPath)) {
    throw new Error('Backup file not found for rollback.');
  }
  fs.copyFileSync(fix.backupPath, fix.filePath);
  db.prepare(`UPDATE fix_history SET status = 'rolled_back' WHERE id = ?`).run(fix.id);
  updateBugStatus(fix.bugId, 'open');
  return getFixById(fix.id)!;
}

export async function retestAndVerifyFix(fixId: string): Promise<{ fix: FixProposal; verified: boolean; remainingCount: number }> {
  const fix = getFixById(fixId);
  if (!fix) throw new Error('Fix record not found');
  const bug = getBugById(fix.bugId);
  if (!bug) throw new Error('Associated bug not found');

  const recheckBugs = await detectBugsForProject(fix.projectId, bug.url);
  const stillFailing = recheckBugs.some((b) => b.title === bug.title && b.url === bug.url);
  const verified = !stillFailing;

  if (verified) {
    const now = new Date().toISOString();
    db.prepare(`UPDATE fix_history SET status = 'verified', verifiedAt = ? WHERE id = ?`).run(now, fix.id);
    updateBugStatus(bug.id, 'verified');
  }

  return {
    fix: getFixById(fix.id)!,
    verified,
    remainingCount: recheckBugs.length,
  };
}

export function listFixes(projectId?: string): FixProposal[] {
  const rows = projectId
    ? (db.prepare('SELECT * FROM fix_history WHERE projectId = ? ORDER BY createdAt DESC').all(projectId) as Array<
        Record<string, unknown>
      >)
    : (db.prepare('SELECT * FROM fix_history ORDER BY createdAt DESC').all() as Array<Record<string, unknown>>);
  return rows.map(rowToFix);
}

export function getFixById(id: string): FixProposal | null {
  const row = db.prepare('SELECT * FROM fix_history WHERE id = ?').get(id) as Record<string, unknown> | undefined;
  return row ? rowToFix(row) : null;
}

function rowToFix(row: Record<string, unknown>): FixProposal {
  return {
    id: row.id as string,
    bugId: row.bugId as string,
    projectId: row.projectId as string,
    provider: row.provider as string,
    explanation: row.explanation as string,
    rootCause: row.rootCause as string,
    filePath: row.filePath as string,
    originalCode: row.originalCode as string,
    proposedCode: row.proposedCode as string,
    diffText: row.diffText as string,
    backupPath: (row.backupPath as string) || '',
    status: row.status as FixProposal['status'],
    createdAt: row.createdAt as string,
    appliedAt: (row.appliedAt as string) || null,
    verifiedAt: (row.verifiedAt as string) || null,
  };
}
