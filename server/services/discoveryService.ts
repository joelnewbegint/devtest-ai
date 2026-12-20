import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Server as SocketServer } from 'socket.io';
import { db, safeJsonParse } from '../db.ts';
import { launchPlaywrightBrowser } from './browserLauncher.ts';
import { getProject, type ProjectRecord } from './projectManager.ts';

export interface DiscoveredPage {
  url: string;
  pathname: string;
  title: string;
  status: number;
  loadTimeMs: number;
  depth: number;
}

export interface DiscoveredForm {
  pageUrl: string;
  action: string;
  method: string;
  inputs: Array<{
    name: string;
    type: string;
    label: string;
    required: boolean;
    placeholder: string;
  }>;
}

export interface DiscoveryMap {
  id: string;
  projectId: string;
  discoveredAt: string;
  pages: DiscoveredPage[];
  links: Array<{ pageUrl: string; text: string; href: string; internal: boolean }>;
  forms: DiscoveredForm[];
  buttons: Array<{ pageUrl: string; text: string; type: string; disabled: boolean }>;
  apis: Array<{ method: string; url: string; source: 'network' | 'source_code'; status?: number }>;
  roles: string[];
  workflows: Array<{ name: string; type: string; entryUrl: string; steps: string[] }>;
  coverage: {
    discoveredPages: number;
    discoveredForms: number;
    discoveredButtons: number;
    discoveredApis: number;
    dialogsCount: number;
    dropdownsCount: number;
    fileOpsCount: number;
    modules: string[];
  };
}

let ioRef: SocketServer | null = null;
export function setDiscoverySocket(io: SocketServer) {
  ioRef = io;
}

const DESTRUCTIVE_TEXT = /\b(delete|remove|drop|destroy|wipe|purge|reset all|format|unsubscribe)\b/i;

function scanSourceCodeRoutes(project: ProjectRecord): {
  apis: Array<{ method: string; url: string; source: 'source_code' }>;
  roles: string[];
  modules: string[];
} {
  const apis: Array<{ method: string; url: string; source: 'source_code' }> = [];
  const roles = new Set<string>();
  const modules = new Set<string>();
  if (!project.directory || !fs.existsSync(project.directory)) {
    return { apis, roles: [], modules: [] };
  }

  const walk = (dir: string, depth = 0) => {
    if (depth > 4) return;
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (['node_modules', '.git', 'dist', 'build', '.next', '__pycache__', 'vendor'].includes(ent.name)) {
        continue;
      }
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        if (depth === 1 && /pages|routes|modules|views|components/i.test(ent.name)) {
          modules.add(ent.name);
        }
        walk(full, depth + 1);
      } else if (/\.(ts|tsx|js|jsx|py|php|html)$/.test(ent.name)) {
        try {
          const content = fs.readFileSync(full, 'utf8');
          // Express / Fastify / Flask / Laravel route patterns
          const routeRegex =
            /\.(get|post|put|patch|delete)\(\s*['"`](\/[^'"`]+)['"`]|@app\.route\(\s*['"`]([^'"`]+)['"`]/gi;
          let m: RegExpExecArray | null;
          while ((m = routeRegex.exec(content)) !== null) {
            const method = (m[1] || 'GET').toUpperCase();
            const routePath = m[2] || m[3];
            if (routePath) {
              apis.push({ method, url: routePath, source: 'source_code' });
            }
          }
          const roleMatches = content.match(/\b(admin|moderator|editor|customer|viewer|manager)\b/gi);
          if (roleMatches) {
            for (const r of roleMatches.slice(0, 5)) roles.add(r.toLowerCase());
          }
        } catch {
          // ignore
        }
      }
    }
  };

  walk(project.directory);
  const seenApi = new Set<string>();
  const dedupedApis = apis.filter((a) => {
    const key = `${a.method} ${a.url}`;
    if (seenApi.has(key)) return false;
    seenApi.add(key);
    return true;
  });

  return { apis: dedupedApis, roles: [...roles], modules: [...modules] };
}

export async function discoverApplication(projectId: string): Promise<DiscoveryMap> {
  const project = getProject(projectId, false);
  if (!project) throw new Error('Project not found');

  const baseUrl = new URL(project.url);
  const maxPages = project.settings.maxPages || 25;
  const browser = await launchPlaywrightBrowser(project.settings.browser || 'chromium', true);

  const visited = new Set<string>();
  const queue: Array<{ url: string; depth: number }> = [{ url: baseUrl.href, depth: 0 }];
  const pages: DiscoveredPage[] = [];
  const links: DiscoveryMap['links'] = [];
  const forms: DiscoveredForm[] = [];
  const buttons: DiscoveryMap['buttons'] = [];
  const networkApis = new Map<string, { method: string; url: string; source: 'network'; status?: number }>();
  let dialogsCount = 0;
  let dropdownsCount = 0;
  let fileOpsCount = 0;

  try {
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 } });
    const page = await context.newPage();

    page.on('response', (resp) => {
      const req = resp.request();
      const type = req.resourceType();
      if (type === 'xhr' || type === 'fetch' || req.url().includes('/api/')) {
        const key = `${req.method()} ${req.url()}`;
        networkApis.set(key, {
          method: req.method(),
          url: req.url(),
          source: 'network',
          status: resp.status(),
        });
      }
    });

    while (queue.length > 0 && pages.length < maxPages) {
      const next = queue.shift()!;
      const normalized = next.url.split('#')[0];
      if (visited.has(normalized)) continue;
      visited.add(normalized);

      ioRef?.emit('discovery:progress', {
        projectId,
        currentUrl: normalized,
        discoveredCount: pages.length,
      });

      const started = Date.now();
      let status = 0;
      try {
        const resp = await page.goto(normalized, { waitUntil: 'domcontentloaded', timeout: 15000 });
        status = resp?.status() ?? 0;
        await page.waitForTimeout(350);
      } catch {
        pages.push({
          url: normalized,
          pathname: new URL(normalized).pathname,
          title: 'Failed to load',
          status: 0,
          loadTimeMs: Date.now() - started,
          depth: next.depth,
        });
        continue;
      }

      const loadTimeMs = Date.now() - started;
      const title = await page.title().catch(() => '');
      const pathname = new URL(normalized).pathname;

      pages.push({ url: normalized, pathname, title, status, loadTimeMs, depth: next.depth });

      const domData = await page.evaluate(() => {
        const anchors = [...document.querySelectorAll('a[href]')].map((a) => ({
          text: (a.textContent || '').trim().slice(0, 80),
          href: (a as HTMLAnchorElement).href,
        }));

        const formEls = [...document.querySelectorAll('form')].map((f) => {
          const inputs = [...f.querySelectorAll('input, textarea, select')].map((el) => {
            const input = el as HTMLInputElement;
            const id = input.id;
            const labelEl = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : input.closest('label');
            return {
              name: input.name || input.id || '',
              type: input.tagName.toLowerCase() === 'select' ? 'select' : input.type || 'text',
              label: (labelEl?.textContent || input.getAttribute('aria-label') || '').trim(),
              required: input.required,
              placeholder: input.placeholder || '',
            };
          });
          return {
            action: f.getAttribute('action') || '',
            method: (f.getAttribute('method') || 'GET').toUpperCase(),
            inputs,
          };
        });

        const standaloneInputs = document.querySelectorAll('input:not(form input), select:not(form select)').length;
        const btnEls = [...document.querySelectorAll('button, [role="button"], input[type="submit"]')].map((b) => ({
          text: (b.textContent || (b as HTMLInputElement).value || '').trim().slice(0, 80),
          type: (b as HTMLButtonElement).type || 'button',
          disabled: (b as HTMLButtonElement).disabled || false,
        }));

        const dialogs = document.querySelectorAll('[role="dialog"], dialog, [data-modal], .modal').length;
        const dropdowns = document.querySelectorAll('select, [role="combobox"], [role="menu"]').length;
        const fileOps = document.querySelectorAll('input[type="file"], a[download]').length;

        return { anchors, formEls, standaloneInputs, btnEls, dialogs, dropdowns, fileOps };
      });

      dialogsCount += domData.dialogs;
      dropdownsCount += domData.dropdowns;
      fileOpsCount += domData.fileOps;

      for (const a of domData.anchors) {
        if (!a.href || a.href.startsWith('javascript:') || a.href.startsWith('mailto:')) continue;
        try {
          const u = new URL(a.href, normalized);
          const internal = u.origin === baseUrl.origin;
          links.push({ pageUrl: normalized, text: a.text, href: u.href, internal });
          const cleanHref = u.href.split('#')[0];
          if (internal && !visited.has(cleanHref) && !DESTRUCTIVE_TEXT.test(a.text) && next.depth < 3) {
            queue.push({ url: cleanHref, depth: next.depth + 1 });
          }
        } catch {
          // ignore
        }
      }

      for (const f of domData.formEls) {
        forms.push({ pageUrl: normalized, ...f });
      }
      for (const b of domData.btnEls) {
        buttons.push({ pageUrl: normalized, ...b });
      }
    }

    await context.close();
  } finally {
    await browser.close();
  }

  const staticScan = scanSourceCodeRoutes(project);
  const allApis = [...networkApis.values(), ...staticScan.apis];

  const workflows: DiscoveryMap['workflows'] = [];
  const authForm = forms.find((f) => f.inputs.some((i) => i.type === 'password'));
  if (authForm) {
    workflows.push({
      name: 'Authentication Workflow',
      type: 'auth',
      entryUrl: authForm.pageUrl,
      steps: ['Open login page', 'Fill credentials', 'Submit form', 'Verify authenticated session'],
    });
  }
  for (const f of forms.filter((fm) => fm !== authForm).slice(0, 6)) {
    workflows.push({
      name: `Form Submission (${new URL(f.pageUrl).pathname})`,
      type: 'form',
      entryUrl: f.pageUrl,
      steps: ['Open page', `Fill ${f.inputs.length} fields`, 'Submit form', 'Check validation and response'],
    });
  }
  if (pages.length > 1) {
    workflows.push({
      name: 'Multi-Page Navigation',
      type: 'navigation',
      entryUrl: baseUrl.href,
      steps: pages.slice(0, 6).map((p) => `Navigate to ${p.pathname}`),
    });
  }

  const modules = new Set<string>(staticScan.modules);
  for (const p of pages) {
    const seg = p.pathname.split('/').filter(Boolean)[0] || 'home';
    modules.add(seg);
  }

  const id = `disc_${crypto.randomUUID().slice(0, 8)}`;
  const discoveredAt = new Date().toISOString();
  const coverage = {
    discoveredPages: pages.length,
    discoveredForms: forms.length,
    discoveredButtons: buttons.length,
    discoveredApis: allApis.length,
    dialogsCount,
    dropdownsCount,
    fileOpsCount,
    modules: [...modules],
  };

  db.prepare(
    `INSERT INTO discovery_maps (id, projectId, discoveredAt, pagesJson, linksJson, formsJson, buttonsJson, apisJson, rolesJson, workflowsJson, coverageJson)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    projectId,
    discoveredAt,
    JSON.stringify(pages),
    JSON.stringify(links.slice(0, 300)),
    JSON.stringify(forms),
    JSON.stringify(buttons.slice(0, 300)),
    JSON.stringify(allApis),
    JSON.stringify(staticScan.roles),
    JSON.stringify(workflows),
    JSON.stringify(coverage)
  );

  return {
    id,
    projectId,
    discoveredAt,
    pages,
    links: links.slice(0, 300),
    forms,
    buttons: buttons.slice(0, 300),
    apis: allApis,
    roles: staticScan.roles,
    workflows,
    coverage,
  };
}

export function getLatestDiscovery(projectId: string): DiscoveryMap | null {
  const row = db
    .prepare('SELECT * FROM discovery_maps WHERE projectId = ? ORDER BY discoveredAt DESC LIMIT 1')
    .get(projectId) as Record<string, unknown> | undefined;
  if (!row) return null;
  return {
    id: row.id as string,
    projectId: row.projectId as string,
    discoveredAt: row.discoveredAt as string,
    pages: safeJsonParse(row.pagesJson as string, []),
    links: safeJsonParse(row.linksJson as string, []),
    forms: safeJsonParse(row.formsJson as string, []),
    buttons: safeJsonParse(row.buttonsJson as string, []),
    apis: safeJsonParse(row.apisJson as string, []),
    roles: safeJsonParse(row.rolesJson as string, []),
    workflows: safeJsonParse(row.workflowsJson as string, []),
    coverage: safeJsonParse(row.coverageJson as string, {
      discoveredPages: 0,
      discoveredForms: 0,
      discoveredButtons: 0,
      discoveredApis: 0,
      dialogsCount: 0,
      dropdownsCount: 0,
      fileOpsCount: 0,
      modules: [],
    }),
  };
}
