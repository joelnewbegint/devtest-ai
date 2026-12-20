import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export const SYSTEMD_SERVICE_NAME = 'playwright-sense.service';
export const SYSTEMD_SERVICE_PATH = path.join(
  os.homedir(),
  '.config',
  'systemd',
  'user',
  SYSTEMD_SERVICE_NAME
);

export async function getSystemdStatus(): Promise<{
  installed: boolean;
  active: boolean;
  enabled: boolean;
  statusText: string;
  logs: string;
  servicePath: string;
}> {
  const installed = fs.existsSync(SYSTEMD_SERVICE_PATH);
  if (!installed) {
    return {
      installed: false,
      active: false,
      enabled: false,
      statusText: 'Not installed',
      logs: '',
      servicePath: SYSTEMD_SERVICE_PATH,
    };
  }

  let active = false;
  let enabled = false;
  let statusText = '';
  let logs = '';

  try {
    const { stdout } = await execFileAsync('systemctl', ['--user', 'is-active', SYSTEMD_SERVICE_NAME], {
      timeout: 3000,
    });
    active = stdout.trim() === 'active';
  } catch {
    active = false;
  }

  try {
    const { stdout } = await execFileAsync('systemctl', ['--user', 'is-enabled', SYSTEMD_SERVICE_NAME], {
      timeout: 3000,
    });
    enabled = stdout.trim() === 'enabled';
  } catch {
    enabled = false;
  }

  try {
    const { stdout } = await execFileAsync('systemctl', ['--user', 'status', SYSTEMD_SERVICE_NAME, '--no-pager'], {
      timeout: 3000,
    });
    statusText = stdout;
  } catch (err: unknown) {
    statusText = String((err as { stdout?: string }).stdout || err);
  }

  try {
    const { stdout } = await execFileAsync(
      'journalctl',
      ['--user', '-u', SYSTEMD_SERVICE_NAME, '-n', '40', '--no-pager'],
      { timeout: 3000 }
    );
    logs = stdout;
  } catch {
    logs = '';
  }

  return { installed, active, enabled, statusText, logs, servicePath: SYSTEMD_SERVICE_PATH };
}

export async function controlSystemdService(
  action: 'start' | 'stop' | 'restart' | 'enable' | 'disable'
): Promise<{ ok: boolean; message: string }> {
  if (!fs.existsSync(SYSTEMD_SERVICE_PATH)) {
    throw new Error(`Systemd user service file not found at ${SYSTEMD_SERVICE_PATH}`);
  }
  await execFileAsync('systemctl', ['--user', action, SYSTEMD_SERVICE_NAME], { timeout: 10000 });
  return { ok: true, message: `Executed systemctl --user ${action} ${SYSTEMD_SERVICE_NAME}` };
}
