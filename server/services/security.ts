import fs from 'node:fs';
import path from 'node:path';

const SECRET_KEYS = /pass(word)?|token|secret|api[-_]?key|auth(orization)?|cookie|session|credential/i;

export function maskSensitiveText(input: string): string {
  if (!input) return input;
  return input
    .replace(/(Bearer\s+)[A-Za-z0-9\-._~+/]+=*/gi, '$1[MASKED]')
    .replace(/("(?:password|token|secret|apiKey|api_key|authorization)"\s*:\s*")([^"]+)(")/gi, '$1[MASKED]$3')
    .replace(/((?:password|token|secret|api_key|apikey)=)([^\s&]+)/gi, '$1[MASKED]');
}

export function maskSensitiveObject<T>(obj: T): T {
  if (obj === null || obj === undefined) return obj;
  if (typeof obj === 'string') return maskSensitiveText(obj) as unknown as T;
  if (Array.isArray(obj)) return obj.map((item) => maskSensitiveObject(item)) as unknown as T;
  if (typeof obj === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
      if (SECRET_KEYS.test(k) && typeof v === 'string' && v.length > 0) {
        out[k] = v.length <= 4 ? '****' : `${v.slice(0, 2)}***${v.slice(-2)}`;
      } else {
        out[k] = maskSensitiveObject(v);
      }
    }
    return out as T;
  }
  return obj;
}

export function isAuthorizedLocalOrStagingUrl(rawUrl: string): {
  allowed: boolean;
  reason?: string;
  hostname?: string;
} {
  try {
    const parsed = new URL(rawUrl);
    if (!['http:', 'https:'].includes(parsed.protocol)) {
      return { allowed: false, reason: 'Only HTTP/HTTPS URLs are permitted.' };
    }
    const host = parsed.hostname.toLowerCase();
    const isLocal =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.startsWith('192.168.') ||
      host.startsWith('10.') ||
      host.includes('staging');

    if (!isLocal) {
      return {
        allowed: false,
        hostname: host,
        reason: `Active security/load testing is blocked for non-local/production host "${host}".`,
      };
    }
    return { allowed: true, hostname: host };
  } catch {
    return { allowed: false, reason: 'Invalid URL format.' };
  }
}

export function validateProjectDirectory(dirPath: string): {
  valid: boolean;
  resolved: string;
  error?: string;
} {
  if (!dirPath || !dirPath.trim()) {
    return { valid: true, resolved: '' };
  }
  const resolved = path.resolve(dirPath.trim());
  const blockedPrefixes = ['/bin', '/sbin', '/usr', '/etc', '/var', '/boot', '/sys', '/proc', '/dev', '/root'];
  if (resolved === '/' || blockedPrefixes.some((p) => resolved === p || resolved.startsWith(`${p}/`))) {
    return { valid: false, resolved, error: 'System directories cannot be registered as project directories.' };
  }
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    return { valid: false, resolved, error: `Directory does not exist: ${resolved}` };
  }
  return { valid: true, resolved };
}

const ALLOWED_COMMAND_PREFIXES = [
  'npm ',
  'npx ',
  'pnpm ',
  'yarn ',
  'bun ',
  'node ',
  'python ',
  'python3 ',
  'flask ',
  'uvicorn ',
  'gunicorn ',
  'php ',
  'composer ',
  'vite',
  'next ',
  'ng ',
];

export function validateServerCommand(cmd: string): { valid: boolean; error?: string } {
  const trimmed = cmd.trim();
  if (!trimmed) return { valid: true };
  if (/[;&|`$<>]/.test(trimmed)) {
    return {
      valid: false,
      error: 'Shell metacharacters (;, &, |, `, $, <, >) are blocked in server startup commands for safety.',
    };
  }
  const allowed = ALLOWED_COMMAND_PREFIXES.some((prefix) => trimmed.startsWith(prefix) || trimmed === prefix.trim());
  if (!allowed) {
    return {
      valid: false,
      error: 'Command must start with a recognized runtime/dev tool (npm, npx, pnpm, yarn, bun, node, python, python3, php, vite, etc.).',
    };
  }
  return { valid: true };
}

export function isPathInsideRoot(targetPath: string, rootDir: string): boolean {
  const rel = path.relative(path.resolve(rootDir), path.resolve(targetPath));
  return Boolean(rel && !rel.startsWith('..') && !path.isAbsolute(rel));
}
