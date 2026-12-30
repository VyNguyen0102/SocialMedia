import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

let userData: string;
let app: ElectronApplication;
let server: Server;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app.close();
  server?.close();
  removeTempUserData(userData);
});

test('SOC-5 TC-10: development has no updates', async () => {
  app = await launchApp(userData);
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'About' }).click();
  await expect(page.getByRole('button', { name: 'Check for updates' })).toBeDisabled();
  await expect(page.getByText('Updates are disabled in development')).toBeVisible();
});

test('SOC-5: a newer version is found', async () => {
  test.skip(process.platform !== 'darwin', 'Windows would download a real installer');
  let version = '0.0.1';
  server = createServer((_request, response) => {
    response.end(`version: ${version}\nfiles:\n  - url: a.zip\n    sha512: eA==\n    size: 1\n`);
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  app = await launchApp(userData, [], {
    SMM_TEST_UPDATE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  });
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'About' }).click();
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.getByText('You are up to date')).toBeVisible();
  version = '9.9.9';
  await page.getByRole('button', { name: 'Check for updates' }).click();
  await expect(page.locator('.banner.update')).toContainText('Version 9.9.9 is available');
  await takeScreenshot(page, 'SOC-5-update');
  await page.getByRole('button', { name: 'Later' }).click();
  await expect(page.locator('.banner.update')).toHaveCount(0);
});
