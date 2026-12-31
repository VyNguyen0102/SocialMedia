import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { Api } from '../../src/shared/ipc/api';
import { startFakeFacebook } from './helpers/fake-facebook';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { seedAccounts } from './helpers/seed';

declare const window: { api: Api };
// The tests are compiled without the DOM types.
declare const DataTransfer: new () => { setData(type: string, value: string): void };
declare const ClipboardEvent: new (
  type: string,
  init: { clipboardData: unknown; bubbles: boolean },
) => Event;

let userData: string;
let app: ElectronApplication;
let facebook: Awaited<ReturnType<typeof startFakeFacebook>>;

test.beforeEach(async () => {
  userData = createTempUserData();
  facebook = await startFakeFacebook();
});

test.afterEach(async () => {
  await app.close().catch(() => undefined);
  facebook.stop();
  removeTempUserData(userData);
});

async function launch(): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], facebook.env);
  return app.firstWindow();
}

const rows = (page: Page) => page.locator('.account');
const row = (page: Page, name: string) =>
  rows(page).filter({ has: page.locator('.account-name', { hasText: name }) });
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Runs an action that opens a login window and returns that window. */
async function loginWindow(action: () => Promise<void>): Promise<Page> {
  const [win] = await Promise.all([app.waitForEvent('window'), action()]);
  await win.waitForLoadState('domcontentloaded');
  return win;
}

test('TC-1: the empty page offers both ways to add an account', async () => {
  const page = await launch();
  await expect(button(page, 'Add fanpage')).toBeVisible();
  await expect(button(page, 'Add personal profile')).toBeVisible();
  await expect(page.getByText('No accounts match')).toHaveCount(0);
  await takeScreenshot(page, 'SOC-7-TC-1-empty');
});

test('TC-2, TC-6, TC-7: rows, badges, search and filters', async () => {
  seedAccounts(userData, [
    { name: 'My Shop', tags: ['Food', 'Client A'] },
    { name: 'SHOPPING Mall', status: 'token_expired', tags: ['Client A'] },
    { name: 'Cà Phê Sữa', status: 'unknown' },
    { name: 'Lan Anh', type: 'personal', status: 'logged_out' },
    { name: 'Đồ Ăn Ngon', type: 'personal', status: 'checkpoint' },
  ]);
  const page = await launch();
  await expect(page.locator('.badge')).toHaveText([
    'Connected',
    'Token expired',
    'Not checked',
    'Logged out',
    'Checkpoint',
  ]);
  await expect(row(page, 'Lan Anh').locator('.avatar')).toHaveText('LA');
  await expect(button(page, 'Log in')).toHaveCount(1);
  await expect(button(page, 'Mark resolved')).toHaveCount(1);
  await takeScreenshot(page, 'SOC-7-TC-2-rows');

  const search = page.getByRole('searchbox');
  for (const [query, names] of [
    ['shop', ['My Shop', 'SHOPPING Mall']],
    ['cafe', []],
    ['ca phe', ['Cà Phê Sữa']],
    ['DO AN', ['Đồ Ăn Ngon']],
    ['%', []],
  ] as const) {
    await search.fill(query);
    await expect(page.locator('.account-name')).toHaveText([...names]);
  }

  await search.fill('');
  await page.getByText('Filter by tag').click();
  await page.getByRole('checkbox', { name: 'Food' }).first().check();
  await expect(page.locator('.account-name')).toHaveText(['My Shop']);
  await page.getByRole('checkbox', { name: 'Client A' }).first().check();
  await expect(page.locator('.account-name')).toHaveText(['My Shop', 'SHOPPING Mall']);
  await search.fill('phe');
  await expect(page.getByText('No accounts match your filters')).toBeVisible();
  await button(page, 'Clear filters').click();
  await expect(rows(page)).toHaveCount(5);
  await expect(search).toHaveValue('');
});

test('TC-3, TC-9: create, assign, edit and delete tags', async () => {
  seedAccounts(userData, [{ name: 'X' }, { name: 'Y' }]);
  const page = await launch();
  await button(page, 'Manage tags').click();
  const name = page.getByRole('textbox', { name: 'New tag name' });
  await name.fill('Client A');
  await name.press('Enter');
  await expect(page.locator('.tag-row')).toHaveText([/Client A/]);
  await name.fill(' client a ');
  await name.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('A tag with this name already exists');
  await button(page, 'Close').click();

  await row(page, 'X').getByText('Tags').click();
  // Not check(): the box changes only after the main process has saved the tag.
  await row(page, 'X').getByRole('checkbox', { name: 'Client A' }).click();
  await expect(row(page, 'X').locator('.chip')).toHaveText([/Client A/]);
  await expect(row(page, 'Y').locator('.chip')).toHaveCount(0);
  await page.keyboard.press('Escape');

  await button(page, 'Manage tags').click();
  await button(page, 'Edit Client A').click();
  const form = page.locator('.tag-list form');
  await form.getByRole('textbox').fill('Client B');
  await form.getByRole('radio', { name: '#22C55E' }).click();
  await takeScreenshot(page, 'SOC-7-TC-9-tag-manager');
  await form.getByRole('button', { name: 'Save' }).click();
  await button(page, 'Close').click();
  const chip = row(page, 'X').locator('.chip');
  await expect(chip).toHaveText([/Client B/]);
  await expect(chip).toHaveCSS('background-color', 'rgb(34, 197, 94)');

  await button(page, 'Remove Client B').click();
  await expect(chip).toHaveCount(0);
});

test('TC-11, TC-13: cancelled and blocked deletions change nothing', async () => {
  seedAccounts(userData, [{ name: 'Shop', tags: ['Food'] }]);
  const page = await launch();
  await button(page, 'Delete').click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(row(page, 'Shop').locator('.chip')).toHaveCount(1);

  // Scheduled posts do not exist yet, so the answer of the main process is replaced.
  await app.evaluate(({ ipcMain }) => {
    ipcMain.removeHandler('accounts:countBlocking');
    ipcMain.handle('accounts:countBlocking', () => ({ ok: true, value: 2 }));
  });
  await button(page, 'Delete').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText(
    'This account has 2 scheduled posts. Unschedule or move them first.',
  );
  await expect(dialog.getByRole('button', { name: 'Delete' })).toHaveCount(0);
});

test('SOC-9: personal profile login, restart and deletion', async () => {
  const page = await launch();
  await button(page, 'Add personal profile').click();
  await button(page, 'Continue to login').click();
  await expect(page.getByRole('alert')).toHaveText('Enter a name of 1 to 100 characters.');
  await page.getByRole('textbox', { name: 'Display name' }).fill('Lan personal');
  const login = await loginWindow(() => button(page, 'Continue to login').click());
  await expect(row(page, 'Lan personal').locator('.badge')).toHaveText('Logged out');

  // Security settings; a new tab opens in the same window.
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('login'));
    const contents = win?.webContents as unknown as {
      getLastWebPreferences(): Electron.WebPreferences;
    };
    const { preload, sandbox, contextIsolation, nodeIntegration } =
      contents.getLastWebPreferences();
    return { preload: preload ?? null, sandbox, contextIsolation, nodeIntegration };
  });
  expect(preferences).toEqual({
    preload: null,
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
  });
  await login.getByText('New tab').click();
  await login.waitForURL('**/other');
  expect(app.windows()).toHaveLength(2);

  // Closing without a login keeps the account; a checkpoint is remembered.
  await login.close();
  const again = await loginWindow(() => button(page, 'Log in').click());
  await again.getByText('Need check').click();
  await again.waitForURL('**/checkpoint/1');
  // Longer than the app waits after a cookie change.
  await again.waitForTimeout(1500);
  expect(again.isClosed()).toBe(false);
  await expect(row(page, 'Lan personal').locator('.badge')).toHaveText('Checkpoint');
  await again.close();
  await expect(row(page, 'Lan personal').locator('.badge')).toHaveText('Checkpoint');

  // The login cookie is already there, so a normal page ends the checkpoint.
  await button(page, 'Open').click();
  await expect(page.locator('.browser-tab')).toHaveCount(1);
  await page.getByRole('link', { name: 'List' }).click();
  await expect(row(page, 'Lan personal').locator('.badge')).toHaveText('Connected');
  await expect(button(page, 'Log in')).toHaveCount(0);
  await takeScreenshot(page, 'SOC-9-connected');
  await app.close();

  // The session survives a restart, and deleting the account removes it.
  const restarted = await launch();
  await expect(restarted.locator('.badge')).toHaveText('Connected');
  const partitions = join(userData, 'Partitions');
  const [folder] = readdirSync(partitions).filter((name) => name.startsWith('acct-'));
  const cookies = await app.evaluate(
    async ({ session }, partition) =>
      (await session.fromPartition(partition).cookies.get({ name: 'c_user' })).length,
    `persist:${folder}`,
  );
  expect(cookies).toBe(1);
  await button(restarted, 'Delete').click();
  await restarted.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(restarted.getByText('No accounts yet')).toBeVisible();
  await app.close();

  // Chromium may write an empty cache index on quit; the next start removes it.
  await expect((await launch()).getByText('No accounts yet')).toBeVisible();
  expect(existsSync(join(partitions, folder ?? ''))).toBe(false);
});

test('SOC-9 TC-8: a login page that does not load offers a retry', async () => {
  facebook.stop();
  const page = await launch();
  await button(page, 'Add personal profile').click();
  await page.getByRole('textbox', { name: 'Display name' }).fill('Lan');
  const login = await loginWindow(() => button(page, 'Continue to login').click());
  await expect(login.getByRole('button', { name: 'Retry' })).toBeVisible();
  await expect(row(page, 'Lan').locator('.badge')).toHaveText('Logged out');
});

test('SOC-8: set up the Meta app and connect fanpages', async () => {
  const page = await launch();
  await button(page, 'Add fanpage').click();
  await button(page, 'Connect with Facebook').click();
  await expect(page.getByRole('alert')).toContainText('Enter your Meta App ID and App Secret');
  await page.getByRole('link', { name: 'Open Facebook settings' }).click();

  const appId = page.getByLabel('Meta App ID');
  await appId.fill('not-a-number');
  await appId.press('Enter');
  await expect(page.getByRole('alert')).toHaveText('The App ID has digits only.');
  await appId.fill('1234567890');
  await appId.press('Enter');
  const secret = page.getByLabel('App Secret');
  await secret.fill('super-secret-9876');
  await secret.press('Enter');
  await expect(page.getByTestId('secret-status')).toHaveText('Saved: ****9876');
  expect(await page.content()).not.toContain('super-secret');
  await expect(secret).toHaveValue('');
  await expect(page.locator('.checklist li')).toHaveCount(6);
  await takeScreenshot(page, 'SOC-8-settings');

  await page.getByRole('link', { name: 'Accounts' }).click();
  await button(page, 'Add fanpage').click();
  await button(page, 'Connect with Facebook').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('checkbox')).toHaveCount(2);
  await expect(dialog).toContainText('business_management');
  await takeScreenshot(page, 'SOC-8-picker');
  await dialog.getByRole('checkbox', { name: 'Tiệm Bánh' }).uncheck();
  await button(page, 'Add 1 page').click();
  await expect(rows(page)).toHaveCount(1);
  await expect(row(page, 'Quán Cà Phê').locator('.badge')).toHaveText('Connected');
  const avatar = row(page, 'Quán Cà Phê').locator('img.avatar');
  await expect(avatar).toBeVisible();
  await expect
    .poll(() => avatar.evaluate((img) => (img as { naturalWidth?: number }).naturalWidth))
    .toBe(1);

  facebook.denyLogin();
  await button(page, 'Add fanpage').click();
  await button(page, 'Use a different Facebook account').click();
  await expect(page.getByRole('alert')).toHaveText('Facebook login cancelled');
  await expect(rows(page)).toHaveCount(1);
});

test('SOC-10 TC-6: accounts that need attention', async () => {
  seedAccounts(userData, [
    { name: 'Fine' },
    { name: 'New', status: 'unknown' },
    { name: 'Expired', status: 'token_expired' },
    { name: 'Blocked', type: 'personal', status: 'checkpoint' },
  ]);
  const page = await launch();
  await button(page, '2 need attention').click();
  await expect(page.locator('.account-name')).toHaveText(['Expired', 'Blocked']);
  await takeScreenshot(page, 'SOC-10-TC-6-attention');
  await button(page, 'Show all').click();
  await expect(rows(page)).toHaveCount(4);
  await button(page, 'Mark resolved').click();
  await expect(row(page, 'Blocked').locator('.badge')).toHaveText('Connected');
  await expect(button(page, '1 needs attention')).toBeVisible();
});

test('SOC-10: an expired page is found and reconnected', async () => {
  const page = await launch();
  await page.evaluate(async () => {
    await window.api.settings.set('facebook.appId', '1234567890');
    await window.api.invoke('secrets:set', {
      ...{ ownerType: 'app', ownerId: 'app', name: 'facebook.app_secret', value: 'secret-9876' },
    });
  });
  await button(page, 'Add fanpage').click();
  await button(page, 'Connect with Facebook').click();
  await button(page, 'Add 2 pages').click();
  await expect(rows(page)).toHaveCount(2);
  await button(page, 'Check now').click();
  await expect(button(page, 'Check now')).toBeEnabled();
  await expect(page.locator('.badge')).toHaveText(['Connected', 'Connected']);

  facebook.failPages(190);
  await button(page, 'Check now').click();
  await expect(button(page, '2 need attention')).toBeVisible();
  await expect(rows(page).first()).toContainText('Token expired');
  await rows(page).first().getByRole('button', { name: 'Reconnect' }).click();
  await button(page, 'Connect with Facebook').click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.badge')).toHaveText(['Connected', 'Token expired']);
  await expect(rows(page)).toHaveCount(2);

  facebook.failPages(4);
  await button(page, 'Check now').click();
  await expect(page.getByText(/^Last check failed: /)).toHaveCount(2);
  await expect(page.locator('.badge')).toHaveText(['Connected', 'Token expired']);
});

test('every account has a note with basic formatting', async () => {
  seedAccounts(userData, [{ name: 'Shop', tags: ['Food'] }, { name: 'Other' }]);
  const page = await launch();
  await expect(page.getByText('No note yet')).toHaveCount(2);
  await row(page, 'Shop').getByRole('button', { name: 'Add note' }).click();
  const editor = page.getByRole('textbox', { name: 'Note for Shop' });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveAttribute('data-empty');
  await button(page, 'Bold').click();
  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.type('Client A');
  await button(page, 'Bold').click();
  await expect(button(page, 'Bold')).toHaveAttribute('aria-pressed', 'false');
  await page.keyboard.press('Enter');
  await button(page, 'Bulleted list').click();
  await page.keyboard.type('Cakes');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Coffee');
  await expect(editor).not.toHaveAttribute('data-empty');
  await takeScreenshot(page, 'note-editor');
  await button(page, 'Save').click();

  const note = row(page, 'Shop').locator('.note-text');
  await expect(note.locator('b')).toHaveText('Client A');
  await expect(note.locator('li')).toHaveText(['Cakes', 'Coffee']);
  await expect(page.getByText('No note yet')).toHaveCount(1);
  await takeScreenshot(page, 'note-list');

  // Pasted text keeps the basic formatting only.
  await button(page, 'Edit note').click();
  await expect(editor.locator('li')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+A');
  await editor.evaluate((element) => {
    const data = new DataTransfer();
    data.setData(
      'text/html',
      '<p onclick="x()" style="color:red">Hi <strong>you</strong> <a href="https://x.test">link</a><img src="x" onerror="x()"></p><script>bad()</script>',
    );
    element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true }));
  });
  await button(page, 'Save').click();
  await expect(note).toHaveText('Hi you link');
  await expect(note.locator('b')).toHaveText('you');
  await expect(note.locator('a, img, script, [style], [onclick]')).toHaveCount(0);
  await app.close();

  // A stored note is cleaned as well, for example after restoring a changed backup.
  const db = new Database(join(userData, 'app.db'));
  db.prepare("UPDATE accounts SET note = ? WHERE name = 'Other'").run(
    '<img src=x onerror=alert(1)><u>Safe</u>',
  );
  db.close();
  const again = await launch();
  await expect(row(again, 'Shop').locator('.note-text')).toHaveText('Hi you link');
  await expect(row(again, 'Other').locator('.note-text')).toHaveText('Safe');
  await expect(again.locator('.note-text img')).toHaveCount(0);

  // Deleting all text brings the empty state back.
  await row(again, 'Other').getByRole('button', { name: 'Edit note' }).click();
  await again.keyboard.press('ControlOrMeta+A');
  await again.keyboard.press('Backspace');
  await button(again, 'Save').click();
  await expect(again.getByText('No note yet')).toHaveCount(1);
});
