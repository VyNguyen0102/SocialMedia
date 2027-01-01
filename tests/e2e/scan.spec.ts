import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startFakeFacebook } from './helpers/fake-facebook';
import { LONG_FEED } from './helpers/fake-feed';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { seedAccounts } from './helpers/seed';

let userData: string;
let app: ElectronApplication;
let facebook: Awaited<ReturnType<typeof startFakeFacebook>>;
let origin: string;

test.beforeEach(async () => {
  userData = createTempUserData();
  facebook = await startFakeFacebook();
  facebook.setHome(LONG_FEED);
  origin = new URL(JSON.parse(facebook.env.SMM_TEST_FACEBOOK).loginUrl as string).origin;
  seedAccounts(userData, [{ name: 'Lan', type: 'personal' }]);
});

test.afterEach(async () => {
  await app.close();
  facebook.stop();
  removeTempUserData(userData);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const panelOf = (page: Page) => page.getByRole('complementary', { name: 'Scan this page' });

async function launch(pauseMs: number): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], {
    ...facebook.env,
    SMM_TEST_SCAN_PAUSE_MS: String(pauseMs),
  });
  return app.firstWindow();
}

async function openGroup(page: Page): Promise<void> {
  await page.locator('.account').getByRole('button', { name: 'Open', exact: true }).click();
  await button(page, 'Scan this page').click();
  // The home page is the news feed.
  await expect(panelOf(page)).toContainText('The news feed cannot be scanned');
  await page.getByLabel('Address').fill(`${origin}/groups/1/`);
  await page.getByLabel('Address').press('Enter');
}

test('a group is scanned to its end and its best posts are saved once', async () => {
  const page = await launch(150);
  await openGroup(page);
  const panel = panelOf(page);
  await takeScreenshot(page, 'scan-start');
  await button(page, 'Start scan').click();
  await expect(button(page, 'Start scan')).toBeDisabled();
  await takeScreenshot(page, 'scan-risk');
  await panel.getByLabel('I understand and accept the risk').check();
  await button(page, 'Start scan').click();
  await expect(panel).toContainText('Scanning');
  await expect(panel).toContainText('Scan finished', { timeout: 30_000 });
  // 30 posts without the repeated one; 20% are 6.
  const rows = (): Promise<string[]> => panel.locator('dd').allTextContents();
  expect(await rows()).toEqual(['30', '6', '0', '0', '0', '1']);
  await expect(panel.locator('.scan-count')).toHaveText('6');
  await takeScreenshot(page, 'scan-result');

  // The second scan adds nothing.
  await button(page, 'Close').click();
  await button(page, 'Scan this page').click();
  await button(page, 'Start scan').click();
  await expect(panel).toContainText('Scan finished', { timeout: 30_000 });
  expect(await rows()).toEqual(['30', '6', '6', '0', '0', '1']);
  await panel.getByRole('link', { name: 'Show samples' }).click();
  await expect(page.getByText('6 samples')).toBeVisible();
  await expect(page.getByText('Bài số 29 và phần còn lại')).toBeVisible();
});

test('a scan waits while its page is hidden, and its posts survive a restart', async () => {
  let page = await launch(700);
  await openGroup(page);
  await button(page, 'Start scan').click();
  await panelOf(page).getByLabel('I understand and accept the risk').check();
  await button(page, 'Start scan').click();
  await expect(panelOf(page).locator('.scan-count')).not.toHaveText('0');
  await page.getByRole('link', { name: 'List' }).click();
  await page.waitForTimeout(1500);
  await page.getByRole('link', { name: 'Browser' }).click();
  await expect(panelOf(page)).toContainText('Scanning');
  await app.close();

  page = await launch(150);
  await page.getByRole('link', { name: 'Browser' }).click();
  const panel = panelOf(page);
  await expect(panel).toContainText('The app was closed during this scan');
  await takeScreenshot(page, 'scan-interrupted');
  await button(page, 'Go on').click();
  await expect(panel).toContainText('Scan finished', { timeout: 30_000 });
  await expect(panel.locator('dd').first()).toHaveText('30');
});
