import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import Database from 'better-sqlite3';
import type { Api } from '../../src/shared/ipc/api';
import { createTempUserData, launchApp, removeTempUserData, root } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

// Renderer globals as seen from page.evaluate (this project has no DOM lib).
declare const window: { api: Api };

const migrationNames = readdirSync(join(root, 'src/main/db/migrations'))
  .map((file) => file.replace(/\.sql$/, ''))
  .sort();

let userData: string;
let dbPath: string;
let app: ElectronApplication | undefined;

test.beforeEach(() => {
  userData = createTempUserData();
  dbPath = join(userData, 'app.db');
});

test.afterEach(async () => {
  await app?.close().catch(() => undefined);
  app = undefined;
  removeTempUserData(userData);
});

async function launch(args: string[] = []): Promise<{ app: ElectronApplication; page: Page }> {
  app = await launchApp(userData, args);
  const page = await app.firstWindow();
  await page.waitForLoadState('domcontentloaded');
  return { app, page };
}

function readDb<T>(read: (db: Database.Database) => T): T {
  const db = new Database(dbPath);
  try {
    return read(db);
  } finally {
    db.close();
  }
}

const appliedNames = () =>
  readDb((db) => db.prepare('SELECT name FROM schema_migrations ORDER BY version').pluck().all());

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');

/**
 * Finds a button and returns a function that clicks it with the real mouse.
 * After the app blocks a link's navigation, Playwright locators on that page wait
 * forever, so every button must be located before the first click.
 */
async function locateButton(page: Page, name: string): Promise<() => Promise<void>> {
  const box = await page.getByRole('button', { name }).boundingBox();
  if (!box) throw new Error(`Button not visible: ${name}`);
  return () => page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
}

test('TC-15: first start creates app.db with all migrations', async () => {
  const { app, page } = await launch();
  await expect(page.getByTestId('app-version')).toContainText('Version');
  await takeScreenshot(page, 'TC-15-first-start');
  await app.close();

  expect(existsSync(dbPath)).toBe(true);
  expect(appliedNames()).toEqual(migrationNames);
  // The open section is saved right away; defaults such as the language are not.
  const keys = readDb((db) => db.prepare('SELECT key FROM settings').pluck().all());
  expect(keys.filter((key) => key !== 'ui.lastSection')).toEqual([]);
});

test('TC-16: settings persist over a restart and error codes reach the renderer', async () => {
  const first = await launch();
  await first.page.evaluate(() => window.api.settings.set('ui.language', 'vi'));
  await first.app.close();
  const before = appliedNames();

  const { app, page } = await launch(['--force-system-locale=en-US']);
  expect(await page.evaluate(() => window.api.settings.get('ui.language'))).toBe('vi');
  const message = await page.evaluate(async () => {
    try {
      await (window.api.settings.get as (key: string) => Promise<unknown>)('accessToken');
      return 'resolved';
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
  });
  expect(message).toMatch(/^\[UNKNOWN_SETTING\] /);
  await takeScreenshot(page, 'TC-16-restart');
  await app.close();
  expect(appliedNames()).toEqual(before);
});

test('TC-17: a corrupt app.db shows the startup error window', async () => {
  writeFileSync(dbPath, randomBytes(4096));
  const before = sha256(dbPath);

  const { app, page } = await launch();
  await expect(page.getByTestId('startup-error-reason')).toContainText('database file is damaged');
  await expect(page.getByTestId('startup-error-path')).toHaveText(dbPath);
  const clickOpenFolder = await locateButton(page, 'Open data folder');
  const clickQuit = await locateButton(page, 'Quit');
  expect(app.windows()).toHaveLength(1);
  await takeScreenshot(page, 'TC-17-corrupt-db');

  // Replace the real file manager call, then check both buttons.
  await app.evaluate(({ shell }) => {
    shell.openPath = (path) => {
      (globalThis as { openedPath?: string }).openedPath = path;
      return Promise.resolve('');
    };
  });
  await clickOpenFolder();
  await expect
    .poll(() => app.evaluate(() => (globalThis as { openedPath?: string }).openedPath))
    .toBe(userData);

  const closed = app.waitForEvent('close');
  await clickQuit();
  await closed;
  expect(sha256(dbPath)).toBe(before);
});

test('TC-18: a database from a newer version shows the startup error window', async () => {
  const first = await launch();
  await first.app.close();
  readDb((db) => db.prepare("INSERT INTO schema_migrations VALUES (999, '999_future', 'x')").run());

  const { app, page } = await launch();
  await expect(page.getByTestId('startup-error-reason')).toContainText('999');
  expect(app.windows()).toHaveLength(1);
  await takeScreenshot(page, 'TC-18-newer-db');
  await app.close();
  expect(appliedNames()).toEqual([...migrationNames, '999_future']);
});

test('TC-19: a second instance focuses the first one and exits', async () => {
  const { app, page } = await launch();
  await expect(page.getByTestId('app-version')).toContainText('Version');
  const windowState = () =>
    app.evaluate(({ BrowserWindow }) => {
      const wins = BrowserWindow.getAllWindows();
      return {
        count: wins.length,
        minimized: wins[0]?.isMinimized(),
        focused: wins[0]?.isFocused(),
      };
    });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.minimize());
  await expect.poll(windowState).toMatchObject({ minimized: true });

  const electronPath = await app.evaluate(() => process.execPath);
  const second = spawn(electronPath, [root, `--user-data-dir=${userData}`], { stdio: 'ignore' });
  const exitCode = await new Promise((done, fail) => {
    const timer = setTimeout(() => {
      second.kill();
      fail(new Error('the second instance did not exit within 5 seconds'));
    }, 5000);
    second.once('exit', (code) => {
      clearTimeout(timer);
      done(code);
    });
  });
  expect(exitCode).toBe(0);
  await expect.poll(windowState).toEqual({ count: 1, minimized: false, focused: true });
  await takeScreenshot(page, 'TC-19-second-instance');
});

test('TC-25: the forced system locale sets the language default', async () => {
  const { page } = await launch(['--force-system-locale=vi-VN']);
  expect(await page.evaluate(() => window.api.settings.get('ui.language'))).toBe('vi');
  await takeScreenshot(page, 'TC-25-vietnamese-default');
});
