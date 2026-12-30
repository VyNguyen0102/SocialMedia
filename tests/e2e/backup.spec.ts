import { join } from 'node:path';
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

const launch = () =>
  launchApp(userData, ['--use-mock-keychain'], {
    ...{ SMM_TEST_NO_AUTO_CHECK: '1', SMM_TEST_NO_RELAUNCH: '1' },
  });

test('SOC-35: exports a backup and restores it', async () => {
  seedAccounts(userData, [{ name: 'Shop' }]);
  app = await launch();
  let page = await app.firstWindow();
  const file = join(userData, 'test.smmbackup');
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: path });
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, file);
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'Backup' }).click();
  await page.getByLabel('Include tokens and API keys').check();
  await page.getByLabel('Password', { exact: true }).fill('long enough');
  await page.getByLabel('Repeat password').fill('different');
  await page.getByRole('button', { name: 'Export backup' }).click();
  await expect(page.getByRole('alert')).toHaveText('Passwords do not match');
  await page.getByLabel('Repeat password').fill('long enough');
  await page.getByRole('button', { name: 'Export backup' }).click();
  await expect(page.getByRole('status')).toContainText('test.smmbackup');
  await page.getByLabel('Include tokens and API keys').uncheck();

  await page.getByRole('link', { name: 'Accounts' }).click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.account')).toHaveCount(0);

  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'Backup' }).click();
  await page.getByRole('button', { name: 'Choose backup file' }).click();
  await page.getByLabel('Password', { exact: true }).fill('wrong one');
  await page.getByRole('button', { name: 'Replace and restart' }).click();
  await expect(page.getByRole('alert')).toHaveText('Wrong password');
  await takeScreenshot(page, 'SOC-35-restore');
  await page.getByLabel('Password', { exact: true }).fill('long enough');
  const closed = app.waitForEvent('close');
  await page.getByRole('button', { name: 'Replace and restart' }).click();
  await closed;

  app = await launch();
  page = await app.firstWindow();
  await page.getByRole('link', { name: 'Accounts' }).click();
  await expect(page.locator('.account')).toContainText('Shop');
});
