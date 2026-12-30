import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron, type ElectronApplication } from '@playwright/test';

export const root = resolve(__dirname, '../../..');

/**
 * Launches the built app with its own userData folder, never the user's real one.
 * The UI is English unless args force another locale (the first one wins).
 */
export function launchApp(
  userData: string,
  args: string[] = [],
  env: Record<string, string> = {},
): Promise<ElectronApplication> {
  return electron.launch({
    args: [root, `--user-data-dir=${userData}`, ...args, '--force-system-locale=en-US'],
    cwd: root,
    env: { ...(process.env as Record<string, string>), ...env },
  });
}

export function createTempUserData(): string {
  return mkdtempSync(join(tmpdir(), 'smm-e2e-'));
}

export function removeTempUserData(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
