import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { db, safeJsonParse } from '../db.ts';
import { httpRequest } from './httpClient.ts';
import { getProject } from './projectManager.ts';
import { isAuthorizedLocalOrStagingUrl } from './security.ts';

const execFileAsync = promisify(execFile);

export interface LoadRunRecord {
  id: string;
  projectId: string;
  url: string;
  engine: string;
  vus: number;
  durationSec: number;
  rps: number;
  avgMs: number;
  p95Ms: number;
  errorRate: number;
  successCount: number;
  failCount: number;
  raw: Record<string, unknown>;
  createdAt: string;
}

export async function runLoadTest(opts: {
  projectId: string;
  targetUrl?: string;
  vus?: number;
  durationSec?: number;
  method?: string;
  authorizedLocalConfirmed?: boolean;
}): Promise<LoadRunRecord> {
  const projectId = opts.projectId;
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');
  const url = opts.targetUrl || project.url;

  const authCheck = isAuthorizedLocalOrStagingUrl(url);
  if (!authCheck.allowed) {
    throw new Error(authCheck.reason || 'Load testing is blocked for external/production URLs.');
  }
  if (!opts.authorizedLocalConfirmed) {
    throw new Error('Explicit confirmation is required before running a load test against local/staging targets.');
  }

  // Conservative limits for 16 GB Linux Mint laptop safety
  const vus = Math.min(Math.max(1, Number(opts.vus || 5)), 25);
  const durationSec = Math.min(Math.max(2, Number(opts.durationSec || 8)), 30);

  let k6Available = false;
  try {
    await execFileAsync('which', ['k6'], { timeout: 2000 });
    k6Available = true;
  } catch {
    k6Available = false;
  }

  let engine = '';
  let rps = 0;
  let avgMs = 0;
  let p95Ms = 0;
  let errorRate = 0;
  let successCount = 0;
  let failCount = 0;
  let raw: Record<string, unknown> = {};

  if (k6Available) {
    engine = 'Grafana k6';
    const tmpScript = path.join(os.tmpdir(), `devtest-k6-${Date.now()}.js`);
    const summaryFile = path.join(os.tmpdir(), `devtest-k6-summary-${Date.now()}.json`);
    fs.writeFileSync(
      tmpScript,
      `import http from 'k6/http';
import { check } from 'k6';
export const options = { vus: ${vus}, duration: '${durationSec}s' };
export default function () {
  const res = http.get(${JSON.stringify(url)});
  check(res, { 'status < 400': (r) => r.status < 400 });
}
`,
      'utf8'
    );
    try {
      await execFileAsync('k6', ['run', '--summary-export', summaryFile, tmpScript], {
        timeout: (durationSec + 20) * 1000,
      });
      const sum = JSON.parse(fs.readFileSync(summaryFile, 'utf8')) as {
        metrics?: Record<string, { values?: Record<string, number> }>;
      };
      const reqs = sum.metrics?.http_reqs?.values || {};
      const dur = sum.metrics?.http_req_duration?.values || {};
      const failed = sum.metrics?.http_req_failed?.values || {};
      rps = Number((reqs.rate || 0).toFixed(2));
      avgMs = Number((dur.avg || 0).toFixed(2));
      p95Ms = Number((dur['p(95)'] || 0).toFixed(2));
      errorRate = Number(((failed.rate || 0) * 100).toFixed(2));
      const total = Math.round(reqs.count || 0);
      failCount = Math.round(total * (failed.rate || 0));
      successCount = Math.max(0, total - failCount);
      raw = sum;
    } finally {
      fs.rmSync(tmpScript, { force: true });
      fs.rmSync(summaryFile, { force: true });
    }
  } else {
    engine = 'Built-in Node HTTP Runner (k6 not installed)';
    const latencies: number[] = [];
    const endAt = Date.now() + durationSec * 1000;

    const worker = async () => {
      while (Date.now() < endAt) {
        const t0 = Date.now();
        try {
          const resp = await httpRequest(url, { timeoutMs: 8000 });
          const dt = Date.now() - t0;
          latencies.push(dt);
          if (resp.status < 400) successCount++;
          else failCount++;
        } catch {
          latencies.push(Date.now() - t0);
          failCount++;
        }
      }
    };

    await Promise.all(Array.from({ length: vus }, () => worker()));
    const total = successCount + failCount;
    latencies.sort((a, b) => a - b);
    rps = Number((total / durationSec).toFixed(2));
    avgMs = total ? Number((latencies.reduce((a, b) => a + b, 0) / total).toFixed(2)) : 0;
    p95Ms = latencies.length ? latencies[Math.min(latencies.length - 1, Math.floor(latencies.length * 0.95))] : 0;
    errorRate = total ? Number(((failCount / total) * 100).toFixed(2)) : 0;
    raw = { note: 'Grafana k6 binary not installed; executed conservative Node HTTP concurrency test.' };
  }

  const id = `load_${crypto.randomUUID().slice(0, 8)}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO load_runs (id, projectId, url, engine, vus, durationSec, rps, avgMs, p95Ms, errorRate, successCount, failCount, rawJson, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    projectId,
    url,
    engine,
    vus,
    durationSec,
    rps,
    avgMs,
    p95Ms,
    errorRate,
    successCount,
    failCount,
    JSON.stringify(raw),
    createdAt
  );

  return {
    id,
    projectId,
    url,
    engine,
    vus,
    durationSec,
    rps,
    avgMs,
    p95Ms,
    errorRate,
    successCount,
    failCount,
    raw,
    createdAt,
  };
}

export function listLoadRuns(projectId: string): LoadRunRecord[] {
  const rows = db
    .prepare('SELECT * FROM load_runs WHERE projectId = ? ORDER BY createdAt DESC LIMIT 20')
    .all(projectId) as Array<Record<string, unknown>>;
  return rows.map((r) => ({
    id: r.id as string,
    projectId: r.projectId as string,
    url: r.url as string,
    engine: r.engine as string,
    vus: Number(r.vus || 0),
    durationSec: Number(r.durationSec || 0),
    rps: Number(r.rps || 0),
    avgMs: Number(r.avgMs || 0),
    p95Ms: Number(r.p95Ms || 0),
    errorRate: Number(r.errorRate || 0),
    successCount: Number(r.successCount || 0),
    failCount: Number(r.failCount || 0),
    raw: safeJsonParse(r.rawJson as string, {}),
    createdAt: r.createdAt as string,
  }));
}
