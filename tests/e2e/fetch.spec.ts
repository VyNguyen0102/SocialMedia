import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startFakeFacebook } from './helpers/fake-facebook';
import { LONG_FEED } from './helpers/fake-feed';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { insertAccounts, seedDatabase } from './helpers/seed';

let userData: string;
let app: ElectronApplication;
let facebook: Awaited<ReturnType<typeof startFakeFacebook>>;

test.beforeEach(async () => {
  userData = createTempUserData();
  facebook = await startFakeFacebook();
  facebook.setHome(LONG_FEED);
  const origin = new URL(JSON.parse(facebook.env.SMM_TEST_FACEBOOK).loginUrl as string).origin;
  seedDatabase(userData, (db) => {
    insertAccounts(
      db,
      ['Lan', 'Minh', 'Mai', 'Hoa'].map((name) => ({ name, type: 'personal' })),
    );
    const add = db.prepare(
      `INSERT INTO bookmarks (id, account_id, url, name, created_at)
       SELECT ?, id, ?, ?, '' FROM accounts WHERE name = ?`,
    );
    add.run('b1', `${origin}/groups/9/`, 'Nhóm kín', 'Lan');
    add.run('b2', `${origin}/groups/2/`, 'Nhóm sau', 'Lan');
    add.run('b3', `${origin}/groups/1/`, 'Hội Mẹ Bỉm', 'Minh');
    add.run('b4', `${origin}/groups/2/`, 'Review', 'Mai');
  });
});

test.afterEach(async () => {
  await app.close();
  facebook.stop();
  removeTempUserData(userData);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const panelOf = (page: Page) => page.getByRole('complementary', { name: 'New posts', exact: true });

async function launch(): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], {
    ...facebook.env,
    SMM_TEST_SCAN_PAUSE_MS: '100',
  });
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('link', { name: 'Browser' }).click();
  return page;
}

test('one click reads the bookmarks of all accounts, and the options are kept', async () => {
  let page = await launch();
  const panel = panelOf(page);
  await button(page, 'Get new posts').click();
  await panel.getByLabel('I understand and accept the risk').check();
  await button(page, 'Start scan').click();
  await expect(panel).toContainText('Getting new posts');
  await expect(panel).toContainText('First scan, ');
  await takeScreenshot(page, 'fetch-running');
  await expect(panel).toContainText('New posts saved', { timeout: 40_000 });
  // Lan has to log in; the others are read: the best 6 of 30 posts each.
  await expect(panel.locator('.scan-count')).toHaveText('12');
  const group = (name: string) => panel.locator('section').filter({ hasText: name });
  await expect(group('Lan')).toContainText('The website asks for a login or a check.');
  await expect(group('Lan')).toContainText('Skipped, because this account needs a login');
  await expect(group('Minh')).toContainText('First scan: best 20% of 30 posts');
  await expect(panel).toContainText('Hoa (no bookmark of a page or group)');
  await takeScreenshot(page, 'fetch-result');

  // Leaves out Lan, also after a restart. Then one click is enough, and nothing is new.
  await button(page, 'Options').click();
  const options = page.getByRole('complementary', { name: 'Options for new posts' });
  await expect(options).toContainText('Last read: ');
  await options.getByLabel('Lan').uncheck();
  await takeScreenshot(page, 'fetch-options');
  await button(page, 'Save choice').click();
  await app.close();
  page = await launch();
  await button(page, 'Get new posts').click();
  await expect(panelOf(page)).toContainText('New posts saved', { timeout: 40_000 });
  await expect(panelOf(page).locator('.scan-count')).toHaveText('0');
  await expect(panelOf(page).locator('section')).toHaveCount(2);
  await expect(panelOf(page)).toContainText('No new posts');
});
