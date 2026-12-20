import crypto from 'node:crypto';
import { db, safeJsonParse } from '../db.ts';
import { httpRequest } from './httpClient.ts';
import { maskSensitiveObject, maskSensitiveText } from './security.ts';

export interface ApiAssertion {
  field: 'status' | 'bodyIncludes' | 'maxMs';
  expected: string;
}

export interface ApiRequestRecord {
  id: string;
  projectId: string;
  collection: string;
  name: string;
  method: string;
  url: string;
  headers: Record<string, string>;
  query: Record<string, string>;
  body: string;
  auth: { type?: 'none' | 'bearer' | 'basic'; token?: string; username?: string; password?: string };
  assertions: ApiAssertion[];
  lastStatus: number | null;
  lastDurationMs: number | null;
  lastResponse: Record<string, unknown>;
  createdAt: string;
}

export async function executeApiRequest(input: {
  projectId: string;
  collection?: string;
  name?: string;
  method: string;
  url: string;
  headers?: Record<string, string>;
  query?: Record<string, string>;
  body?: string;
  auth?: ApiRequestRecord['auth'];
  assertions?: ApiAssertion[];
  allowMutating?: boolean;
}): Promise<{
  record: ApiRequestRecord;
  status: number;
  statusText: string;
  durationMs: number;
  headers: Record<string, string>;
  body: string;
  parsedJson: unknown;
  assertionResults: Array<{ assertion: ApiAssertion; passed: boolean; actual: string }>;
}> {
  const method = input.method.toUpperCase();
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method) && !input.allowMutating) {
    throw new Error(
      `Safe read-only mode is active. Explicitly check "Allow data-modifying request (${method})" before sending ${method}.`
    );
  }

  const parsedUrl = new URL(input.url);
  for (const [k, v] of Object.entries(input.query || {})) {
    if (k.trim()) parsedUrl.searchParams.set(k.trim(), v);
  }

  const headers: Record<string, string> = { ...(input.headers || {}) };
  if (input.auth?.type === 'bearer' && input.auth.token) {
    headers['Authorization'] = `Bearer ${input.auth.token}`;
  } else if (input.auth?.type === 'basic' && input.auth.username) {
    const encoded = Buffer.from(`${input.auth.username}:${input.auth.password || ''}`).toString('base64');
    headers['Authorization'] = `Basic ${encoded}`;
  }

  if (['POST', 'PUT', 'PATCH'].includes(method) && input.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const started = Date.now();
  const resp = await httpRequest(parsedUrl.toString(), {
    method,
    headers,
    body: ['GET', 'HEAD'].includes(method) ? undefined : input.body || undefined,
    timeoutMs: 20000,
  });
  const durationMs = Date.now() - started;
  const respText = resp.body;
  let parsedJson: unknown = null;
  try {
    parsedJson = JSON.parse(respText);
  } catch {
    // plain text
  }

  const respHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(resp.headers)) {
    const joined = Array.isArray(v) ? v.join('; ') : v;
    respHeaders[k] = k.toLowerCase().includes('set-cookie') ? maskSensitiveText(joined) : joined;
  }

  const assertions = input.assertions || [];
  const assertionResults = assertions.map((a) => {
    if (a.field === 'status') {
      const passed = String(resp.status) === a.expected.trim();
      return { assertion: a, passed, actual: String(resp.status) };
    }
    if (a.field === 'maxMs') {
      const limit = Number(a.expected) || 1000;
      return { assertion: a, passed: durationMs <= limit, actual: `${durationMs}ms` };
    }
    const passed = respText.includes(a.expected);
    return { assertion: a, passed, actual: passed ? 'Found' : 'Not found' };
  });

  const id = `api_${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const maskedResp = {
    status: resp.status,
    statusText: resp.statusText,
    headers: respHeaders,
    bodyPreview: maskSensitiveText(respText).slice(0, 8000),
    assertionResults,
  };

  db.prepare(
    `INSERT INTO api_requests (id, projectId, collection, name, method, url, headersJson, queryJson, bodyJson, authJson, assertionsJson, lastStatus, lastDurationMs, lastResponseJson, createdAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.projectId,
    input.collection || 'Default',
    input.name || `${method} ${parsedUrl.pathname}`,
    method,
    parsedUrl.toString(),
    JSON.stringify(maskSensitiveObject(headers)),
    JSON.stringify(input.query || {}),
    maskSensitiveText(input.body || ''),
    JSON.stringify(maskSensitiveObject(input.auth || {})),
    JSON.stringify(assertions),
    resp.status,
    durationMs,
    JSON.stringify(maskedResp),
    now
  );

  return {
    record: getApiRequestById(id)!,
    status: resp.status,
    statusText: resp.statusText,
    durationMs,
    headers: respHeaders,
    body: maskSensitiveText(respText),
    parsedJson: parsedJson ? maskSensitiveObject(parsedJson) : null,
    assertionResults,
  };
}

export function listApiRequests(projectId: string): ApiRequestRecord[] {
  const rows = db
    .prepare('SELECT * FROM api_requests WHERE projectId = ? ORDER BY createdAt DESC LIMIT 100')
    .all(projectId) as Array<Record<string, unknown>>;
  return rows.map(rowToApi);
}

export function getApiRequestById(id: string): ApiRequestRecord | null {
  const row = db.prepare('SELECT * FROM api_requests WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  return row ? rowToApi(row) : null;
}

function rowToApi(row: Record<string, unknown>): ApiRequestRecord {
  return {
    id: row.id as string,
    projectId: row.projectId as string,
    collection: (row.collection as string) || 'Default',
    name: row.name as string,
    method: row.method as string,
    url: row.url as string,
    headers: safeJsonParse(row.headersJson as string, {}),
    query: safeJsonParse(row.queryJson as string, {}),
    body: (row.bodyJson as string) || '',
    auth: safeJsonParse(row.authJson as string, {}),
    assertions: safeJsonParse(row.assertionsJson as string, []),
    lastStatus: (row.lastStatus as number) ?? null,
    lastDurationMs: (row.lastDurationMs as number) ?? null,
    lastResponse: safeJsonParse(row.lastResponseJson as string, {}),
    createdAt: row.createdAt as string,
  };
}
