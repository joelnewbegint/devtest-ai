import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { db, safeJsonParse } from '../db.ts';
import { httpRequest } from './httpClient.ts';
import { getProject } from './projectManager.ts';
import { isAuthorizedLocalOrStagingUrl, maskSensitiveText } from './security.ts';

const execFileAsync = promisify(execFile);

export interface SecurityFinding {
  id: string;
  category: 'Headers' | 'Cookies' | 'CORS' | 'Sensitive Exposure' | 'Dependencies' | 'Auth & Input' | 'OWASP ZAP';
  severity: 'Critical' | 'High' | 'Medium' | 'Low' | 'Info';
  title: string;
  description: string;
  remediation: string;
}

export interface SecurityRunRecord {
  id: string;
  projectId: string;
  url: string;
  mode: 'passive' | 'active';
  score: number;
  findings: SecurityFinding[];
  dependencyAudit: Record<string, unknown>;
  headers: Record<string, string>;
  cookies: Array<{ name: string; flags: string; secure: boolean; httpOnly: boolean; sameSite: string }>;
  cors: Record<string, string>;
  createdAt: string;
}

export async function runSecurityScan(opts: {
  projectId: string;
  targetUrl?: string;
  mode?: 'passive' | 'active';
  authorizedLocalConfirmed?: boolean;
}): Promise<SecurityRunRecord> {
  const projectId = opts.projectId;
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');
  const url = opts.targetUrl || project.url;
  const mode = opts.mode || 'passive';

  if (mode === 'active') {
    const authCheck = isAuthorizedLocalOrStagingUrl(url);
    if (!authCheck.allowed) {
      throw new Error(authCheck.reason || 'Active security scanning is restricted to authorized local/staging targets.');
    }
    if (!opts.authorizedLocalConfirmed) {
      throw new Error('Explicit user authorization is required before running an active security scan.');
    }
  }

  const findings: SecurityFinding[] = [];
  const resp = await httpRequest(url, { method: 'GET', timeoutMs: 15000 });
  const html = resp.body;
  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(resp.headers)) {
    headers[k.toLowerCase()] = Array.isArray(v) ? v.join('; ') : v;
  }

  // 1. Security Headers check
  const requiredHeaders: Array<{ key: string; severity: SecurityFinding['severity']; title: string; rem: string }> = [
    {
      key: 'content-security-policy',
      severity: 'High',
      title: 'Missing Content-Security-Policy (CSP) header',
      rem: 'Add a strict Content-Security-Policy header to mitigate XSS and script injection.',
    },
    {
      key: 'x-content-type-options',
      severity: 'Medium',
      title: 'Missing X-Content-Type-Options header',
      rem: 'Set X-Content-Type-Options: nosniff to prevent MIME-type sniffing.',
    },
    {
      key: 'x-frame-options',
      severity: 'Medium',
      title: 'Missing X-Frame-Options / frame-ancestors protection',
      rem: 'Set X-Frame-Options: SAMEORIGIN or CSP frame-ancestors to prevent clickjacking.',
    },
    {
      key: 'referrer-policy',
      severity: 'Low',
      title: 'Missing Referrer-Policy header',
      rem: 'Set Referrer-Policy: strict-origin-when-cross-origin.',
    },
  ];
  for (const h of requiredHeaders) {
    if (!headers[h.key]) {
      findings.push({
        id: `sec_${crypto.randomUUID().slice(0, 6)}`,
        category: 'Headers',
        severity: h.severity,
        title: h.title,
        description: `Response from ${url} did not include "${h.key}".`,
        remediation: h.rem,
      });
    }
  }

  if (headers['x-powered-by']) {
    findings.push({
      id: `sec_${crypto.randomUUID().slice(0, 6)}`,
      category: 'Headers',
      severity: 'Low',
      title: `Server technology disclosed via X-Powered-By (${headers['x-powered-by']})`,
      description: 'Exposing framework headers aids fingerprinting.',
      remediation: 'Disable X-Powered-By (e.g. app.disable("x-powered-by") in Express).',
    });
  }

  // 2. Cookie security inspection
  const rawSetCookie = resp.headers['set-cookie'];
  const setCookies = Array.isArray(rawSetCookie) ? rawSetCookie : rawSetCookie ? [rawSetCookie] : [];
  const cookies = setCookies.map((raw) => {
    const [pair, ...attrs] = raw.split(';').map((s) => s.trim());
    const name = pair.split('=')[0];
    const lower = attrs.map((a) => a.toLowerCase());
    const httpOnly = lower.includes('httponly');
    const secure = lower.includes('secure');
    const sameSiteAttr = lower.find((a) => a.startsWith('samesite=')) || 'unspecified';
    if (!httpOnly) {
      findings.push({
        id: `sec_${crypto.randomUUID().slice(0, 6)}`,
        category: 'Cookies',
        severity: 'Medium',
        title: `Cookie "${name}" missing HttpOnly flag`,
        description: 'Cookies without HttpOnly can be accessed by client-side scripts.',
        remediation: 'Set HttpOnly on session/auth cookies.',
      });
    }
    return { name, flags: attrs.join('; '), secure, httpOnly, sameSite: sameSiteAttr };
  });

  // 3. CORS inspection
  const corsResp = await httpRequest(url, {
    method: 'GET',
    headers: { Origin: 'https://untrusted-origin.example' },
    timeoutMs: 8000,
  }).catch(() => null);
  const getHeader = (h: Record<string, string | string[]> | undefined, k: string) => {
    const val = h?.[k];
    return Array.isArray(val) ? val[0] : val || '';
  };
  const acao = getHeader(corsResp?.headers, 'access-control-allow-origin') || headers['access-control-allow-origin'] || '';
  const acac = getHeader(corsResp?.headers, 'access-control-allow-credentials') || '';
  if (acao === '*' && acac.toLowerCase() === 'true') {
    findings.push({
      id: `sec_${crypto.randomUUID().slice(0, 6)}`,
      category: 'CORS',
      severity: 'High',
      title: 'Insecure CORS: wildcard origin with credentials enabled',
      description: 'Allowing arbitrary origins with credentials exposes authenticated responses.',
      remediation: 'Restrict Access-Control-Allow-Origin to an explicit allowlist.',
    });
  } else if (acao === '*') {
    findings.push({
      id: `sec_${crypto.randomUUID().slice(0, 6)}`,
      category: 'CORS',
      severity: 'Low',
      title: 'Permissive CORS policy (Access-Control-Allow-Origin: *)',
      description: 'Endpoint allows cross-origin reads from any domain.',
      remediation: 'Scope CORS origins if endpoint serves sensitive data.',
    });
  }

  // 4. Sensitive data exposure check in HTML response
  const secretPatterns = [
    { label: 'AWS Key ID', re: /AKIA[0-9A-Z]{16}/ },
    { label: 'Private Key Material', re: /-----BEGIN (?:RSA |EC )?PRIVATE KEY-----/ },
    { label: 'Hardcoded JWT/Bearer Secret', re: /eyJ[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{15,}\.[A-Za-z0-9_-]{10,}/ },
    { label: 'Database connection string', re: /(?:postgres|mysql|mongodb):\/\/[^:\s]+:[^@\s]+@/i },
  ];
  for (const pat of secretPatterns) {
    if (pat.re.test(html)) {
      findings.push({
        id: `sec_${crypto.randomUUID().slice(0, 6)}`,
        category: 'Sensitive Exposure',
        severity: 'Critical',
        title: `Potential ${pat.label} exposed in client HTML`,
        description: maskSensitiveText(`Detected pattern matching ${pat.label} in page response.`),
        remediation: 'Remove secrets from client bundles/HTML and store them strictly server-side.',
      });
    }
  }

  // 5. Dependency vulnerability audit (npm audit) if project directory has package.json
  let dependencyAudit: Record<string, unknown> = { available: false };
  if (project.directory && fs.existsSync(path.join(project.directory, 'package-lock.json'))) {
    try {
      const { stdout } = await execFileAsync('npm', ['audit', '--json'], {
        cwd: project.directory,
        timeout: 20000,
      }).catch((err: { stdout?: string }) => ({ stdout: err.stdout || '{}' }));
      const parsed = JSON.parse(stdout || '{}') as {
        metadata?: { vulnerabilities?: Record<string, number> };
      };
      const vulns = parsed.metadata?.vulnerabilities || {};
      dependencyAudit = { available: true, vulnerabilities: vulns };
      if ((vulns.critical || 0) > 0 || (vulns.high || 0) > 0) {
        findings.push({
          id: `sec_${crypto.randomUUID().slice(0, 6)}`,
          category: 'Dependencies',
          severity: (vulns.critical || 0) > 0 ? 'Critical' : 'High',
          title: `npm audit found ${vulns.critical || 0} critical and ${vulns.high || 0} high vulnerabilities`,
          description: `Dependency vulnerabilities detected in ${project.directory}.`,
          remediation: 'Run npm audit fix and review vulnerable dependencies.',
        });
      }
    } catch {
      // ignore
    }
  }

  // 6. Active authorized probes (strictly safe non-destructive checks on localhost/staging)
  if (mode === 'active') {
    const probeUrl = new URL(url);
    probeUrl.searchParams.set('q', '<script>alert(1)</script>');
    const xssResp = await httpRequest(probeUrl.toString(), { timeoutMs: 8000 }).catch(() => null);
    if (xssResp) {
      const body = xssResp.body;
      if (body.includes('<script>alert(1)</script>')) {
        findings.push({
          id: `sec_${crypto.randomUUID().slice(0, 6)}`,
          category: 'Auth & Input',
          severity: 'High',
          title: 'Unescaped query parameter reflection (Potential Reflected XSS)',
          description: 'Query parameter payload was reflected unescaped in the HTML response.',
          remediation: 'HTML-escape all user input before rendering and enforce CSP.',
        });
      }
    }
  }

  const penalty = findings.reduce((acc, f) => {
    if (f.severity === 'Critical') return acc + 25;
    if (f.severity === 'High') return acc + 15;
    if (f.severity === 'Medium') return acc + 8;
    if (f.severity === 'Low') return acc + 3;
    return acc;
  }, 0);
  const score = Math.max(0, 100 - penalty);

  const id = `secrun_${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();

  db.prepare(
    `INSERT INTO security_runs (id, projectId, url, mode, score, findingsJson, dependencyAuditJson, headersJson, cookiesJson, corsJson, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    projectId,
    url,
    mode,
    score,
    JSON.stringify(findings),
    JSON.stringify(dependencyAudit),
    JSON.stringify(headers),
    JSON.stringify(cookies),
    JSON.stringify({ allowOrigin: acao, allowCredentials: acac }),
    createdAt
  );

  return {
    id,
    projectId,
    url,
    mode,
    score,
    findings,
    dependencyAudit,
    headers,
    cookies,
    cors: { allowOrigin: acao, allowCredentials: acac },
    createdAt,
  };
}

export function listSecurityRuns(projectId: string): SecurityRunRecord[] {
  const rows = db
    .prepare('SELECT * FROM security_runs WHERE projectId = ? ORDER BY createdAt DESC LIMIT 20')
    .all(projectId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
    url: r.url as string,
    mode: r.mode as 'passive' | 'active',
    score: Number(r.score || 0),
    findings: safeJsonParse(r.findingsJson as string, []),
    dependencyAudit: safeJsonParse(r.dependencyAuditJson as string, {}),
    headers: safeJsonParse(r.headersJson as string, {}),
    cookies: safeJsonParse(r.cookiesJson as string, []),
    cors: safeJsonParse(r.corsJson as string, {}),
    createdAt: r.createdAt as string,
  }));
}
