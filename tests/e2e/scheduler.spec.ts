import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { MenuItemConstructorOptions } from 'electron';
import { startFakeFacebook } from './helpers/fake-facebook';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { insertAccounts, seedDatabase } from './helpers/seed';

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

/** Adds one post for each account, scheduled some minutes ago. */
function seedLate(minutes: number, accounts: { name: string; type?: 'personal' }[]): void {
  seedDatabase(userData, (db) => {
    insertAccounts(db, accounts);
    const at = new Date(Date.now() - minutes * 60_000).toISOString();
    for (const { name } of accounts) {
      db.prepare(
        "INSERT INTO posts (id, text, link, source, created_at, updated_at) VALUES (?, ?, '', 'manual', '', '')",
      ).run(...[name, `Post for ${name}`]);
      db.prepare(
        `INSERT INTO post_targets (id, post_id, account_id, account_name, status, scheduled_at)
         SELECT ?, ?, id, name, 'scheduled', ? FROM accounts WHERE name = ?`,
      ).run(name, name, at, name);
    }
  });
}

test('SOC-29: a scheduled post is published to the page once', async () => {
  const page = await launch();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'Facebook' }).click();
  await page.getByLabel('Meta App ID').fill('1234567890');
  await page.getByLabel('Meta App ID').press('Enter');
  await page.getByLabel('App Secret').fill('super-secret-9876');
  await page.getByLabel('App Secret').press('Enter');
  await expect(page.getByTestId('secret-status')).toBeVisible();
  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('button', { name: 'Add fanpage' }).click();
  await page.getByRole('button', { name: 'Connect with Facebook' }).click();
  await page.getByRole('checkbox', { name: 'Tiệm Bánh' }).uncheck();
  await page.getByRole('button', { name: 'Add 1 page' }).click();
  await expect(page.locator('.account')).toHaveCount(1);
  // The default hours would refuse the post at night.
  await page.getByRole('button', { name: 'Posting limits' }).click();
  await page.getByLabel('Post from').fill('00:00');
  await page.getByLabel('Post until').fill('23:59');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();

  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await page.getByRole('link', { name: 'New post' }).click();
  await page.getByLabel('Text').fill('Xin chào');
  await page.getByRole('checkbox', { name: /Quán Cà Phê/ }).check();
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
  await page.getByLabel('Time to post').fill(now.toISOString().slice(0, 16));
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.locator('.post .badge')).toHaveText('Posted');
  expect(facebook.published).toHaveLength(1);
  expect(facebook.published[0]).toContain('Xin chào');
  await takeScreenshot(page, 'SOC-29-posted');
});

test('SOC-28: missed posts wait for the user', async () => {
  seedLate(20, [{ name: 'Shop' }, { name: 'Lan', type: 'personal' }, { name: 'Cafe' }]);
  const page = await launch();
  await page.getByRole('link', { name: '3 overdue' }).click();
  const row = (name: string) => page.locator('.waiting').filter({ hasText: `Post for ${name}` });
  await expect(page.locator('.waiting')).toHaveCount(3);
  await takeScreenshot(page, 'SOC-28-overdue');

  await row('Cafe').getByRole('button', { name: 'Skip' }).click();
  await expect(row('Cafe')).toHaveCount(0);

  await row('Shop').getByRole('button', { name: 'Reschedule' }).click();
  await row('Shop').getByLabel('Time to post').fill('2090-01-10T10:00');
  await row('Shop').getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(row('Shop')).toHaveCount(0);

  // The app never posts to a personal profile itself.
  await expect(row('Lan').getByRole('button', { name: 'Post now' })).toHaveCount(0);
  await expect(row('Lan').getByRole('button', { name: 'Post assisted' })).toBeEnabled();
  expect(facebook.published).toEqual([]);
});

test('SOC-28: closing hides the window, and the menu pauses, opens and quits', async () => {
  const page = await launch();
  await expect(page.getByRole('heading', { name: 'Accounts', exact: true })).toBeVisible();
  await app.evaluate(({ dialog, Menu }) => {
    const state = { notices: 0, menu: [] as MenuItemConstructorOptions[] };
    Object.assign(globalThis, { state });
    dialog.showMessageBox = () => {
      state.notices++;
      return Promise.resolve({ response: 0, checkboxChecked: false });
    };
    const build = Menu.buildFromTemplate.bind(Menu);
    Menu.buildFromTemplate = (template) => {
      state.menu = template as MenuItemConstructorOptions[];
      return build(template);
    };
  });
  const closeWindow = () =>
    app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  const look = () =>
    app.evaluate(({ BrowserWindow }) => {
      const { state } = globalThis as unknown as { state: { notices: number } };
      const win = BrowserWindow.getAllWindows()[0];
      return { notices: state.notices, visible: win?.isVisible() };
    });
  const clickMenu = (id: string) =>
    app.evaluate((_electron, itemId) => {
      const { state } = globalThis as unknown as {
        state: { menu: { id?: string; click?: () => void }[] };
      };
      state.menu.find((item) => item.id === itemId)?.click?.();
    }, id);

  await closeWindow();
  await expect.poll(look).toEqual({ notices: 1, visible: false });
  await app.evaluate(({ app: electronApp }) => electronApp.emit('activate'));
  await expect.poll(look).toEqual({ notices: 1, visible: true });
  await closeWindow();
  await expect.poll(look).toEqual({ notices: 1, visible: false });
  await app.evaluate(({ app: electronApp }) => electronApp.emit('activate'));

  // Changing the language builds the menu again, now where the test sees it.
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByText('Tiếng Việt').click();
  await clickMenu('pause');
  await expect(page.locator('.banner')).toContainText('Lịch đăng đang tạm dừng');
  await page.getByRole('button', { name: 'Tiếp tục lịch đăng' }).click();
  await expect(page.locator('.banner')).toHaveCount(0);
  await closeWindow();
  await expect.poll(look).toMatchObject({ visible: false });
  await clickMenu('open');
  await expect.poll(look).toMatchObject({ visible: true });
  const closed = app.waitForEvent('close');
  await clickMenu('quit').catch(() => undefined);
  await closed;
});
