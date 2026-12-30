import { expect, test, type ElectronApplication } from '@playwright/test';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { seedAccounts } from './helpers/seed';

let userData: string;
let app: ElectronApplication;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app.close();
  removeTempUserData(userData);
});

test('SOC-27: schedule from the editor, with limits per account', async () => {
  seedAccounts(userData, [{ name: 'Shop' }, { name: 'Cafe' }]);
  app = await launchApp(userData, ['--use-mock-keychain'], { SMM_TEST_NO_AUTO_CHECK: '1' });
  const page = await app.firstWindow();

  const shop = page.locator('.account').filter({ hasText: 'Shop' });
  await shop.getByRole('button', { name: 'Posting limits' }).click();
  await page.getByLabel('Posts per day').fill('1');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);

  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  const write = async (text: string) => {
    await page.getByRole('link', { name: 'New post' }).click();
    await page.getByLabel('Text').fill(text);
    await page.getByRole('checkbox', { name: /Shop/ }).check();
    await page.getByRole('checkbox', { name: /Cafe/ }).check();
  };
  await write('First');
  await page.getByLabel('Time to post').fill('2090-01-10T10:00');
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.locator('.post .badge')).toHaveText('Scheduled');
  await expect(page.locator('.post')).toContainText('Next: 1/10/90');

  await write('Second');
  await page.getByLabel('Time to post').fill('2090-01-10T12:00');
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.locator('.skipped-list li')).toHaveCount(1);
  await expect(page.locator('.skipped-list')).toContainText('Shop: Daily limit 1 reached.');
  await takeScreenshot(page, 'SOC-27-limit');
  await page.getByRole('button', { name: /^Schedule at 1\/11\/90/ }).click();
  await expect(page.locator('.skipped-list')).toHaveCount(0);
  await expect(page.locator('.target-row .badge')).toHaveText(['Scheduled', 'Scheduled']);

  await page.getByRole('button', { name: 'Unschedule' }).first().click();
  await expect(page.locator('.target-row .badge')).toHaveCount(1);
  await page.getByRole('button', { name: 'Add to queue' }).click();
  await expect(page.locator('.post').first().locator('.badge')).toHaveText('Scheduled');
});
