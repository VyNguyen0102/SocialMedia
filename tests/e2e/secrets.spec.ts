import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { Api } from '../../src/shared/ipc/api';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';

// Renderer globals as seen from page.evaluate (this project has no DOM lib).
declare const window: { api: Api };

const SECRET = 'sk-test-123456';
const KEY = { ownerType: 'provider', ownerId: 'openai', name: 'api_key' } as const;

let userData: string;
let app: ElectronApplication | undefined;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app?.close().catch(() => undefined);
  app = undefined;
  removeTempUserData(userData);
});

async function launch(): Promise<{ app: ElectronApplication; page: Page }> {
  // The mock keychain keeps tests out of the user's real macOS Keychain.
  app = await launchApp(userData, ['--use-mock-keychain']);
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

function expectNoPlaintextInDb(): void {
  const files = readdirSync(userData).filter((file) => file.startsWith('app.db'));
  expect(files).toContain('app.db');
  for (const file of files) {
    expect(readFileSync(join(userData, file)).includes(SECRET), file).toBe(false);
  }
}

test('TC-12: the real safeStorage encrypts a secret that survives a restart', async () => {
  const first = await launch();
  const saved = await first.page.evaluate((entry) => window.api.secrets.set(entry), {
    ...KEY,
    value: SECRET,
  });
  expect(saved).toEqual({ exists: true, masked: '****3456' });
  expectNoPlaintextInDb();
  await first.app.close();
  expectNoPlaintextInDb();

  const { page } = await launch();
  const status = await page.evaluate((key) => window.api.secrets.get(key), KEY);
  expect(status).toEqual({ exists: true, masked: '****3456', unreadable: false });
  expect(await page.evaluate((key) => window.api.secrets.delete(key), KEY)).toEqual({
    deleted: true,
  });
  expect(await page.evaluate((key) => window.api.secrets.get(key), KEY)).toEqual({
    exists: false,
    masked: null,
    unreadable: false,
  });
});
