import fs from 'node:fs';
import { chromium, firefox, webkit, type Browser } from 'playwright';
import { getAppSettings } from '../db.ts';

export async function launchPlaywrightBrowser(
  browserType: 'chromium' | 'firefox' | 'webkit' = 'chromium',
  headless = true
): Promise<Browser> {
  const settings = getAppSettings();
  const lowResArgs = settings.lowResourceMode
    ? ['--disable-dev-shm-usage', '--disable-gpu-sandbox', '--no-first-run']
    : ['--disable-dev-shm-usage'];

  if (browserType === 'firefox') {
    return firefox.launch({ headless });
  }
  if (browserType === 'webkit') {
    return webkit.launch({ headless });
  }

  const hasSystemChrome = fs.existsSync('/usr/bin/google-chrome');
  if (hasSystemChrome) {
    try {
      return await chromium.launch({
        channel: 'chrome',
        headless,
        args: lowResArgs,
      });
    } catch {
      // fallback to bundled chromium
    }
  }
  return chromium.launch({ headless, args: lowResArgs });
}
