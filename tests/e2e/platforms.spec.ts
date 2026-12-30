import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import sharp from 'sharp';
import type { Api } from '../../src/shared/ipc/api';
import { startFakeFacebook } from './helpers/fake-facebook';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

declare const window: { api: Api };
declare const location: { hash: string };

let userData: string;
let app: ElectronApplication;
let facebook: Awaited<ReturnType<typeof startFakeFacebook>>;

test.beforeEach(async () => {
  userData = createTempUserData();
  facebook = await startFakeFacebook();
});

test.afterEach(async () => {
  await app.close();
  facebook.stop();
  removeTempUserData(userData);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

/** Posts now, whatever the hours of the account are. */
async function postNow(page: Page, account: string): Promise<void> {
  await page.getByRole('checkbox', { name: new RegExp(account) }).check();
  const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000);
  await page.getByLabel('Time to post').fill(now.toISOString().slice(0, 16));
  await button(page, 'Schedule').click();
}

test('SOC-37, SOC-38: connect Instagram and Threads, and post', async () => {
  app = await launchApp(userData, ['--use-mock-keychain'], facebook.env);
  const page = await app.firstWindow();
  await button(page, 'Add Threads').click();
  await button(page, 'Post automatically with an App ID instead').click();
  await button(page, 'Connect with Threads').click();
  await expect(page.getByRole('alert')).toContainText('Enter the Threads App ID');
  await page.getByRole('link', { name: 'Open Threads settings' }).click();
  await page.getByLabel('Threads App ID').fill('1234567890');
  await page.getByLabel('Threads App ID').press('Enter');
  await page.getByLabel('Threads App Secret').fill('threads-secret-1');
  await page.getByLabel('Threads App Secret').press('Enter');
  await page.getByLabel('Redirect URI').fill('http://example.test/x');
  await page.getByLabel('Redirect URI').press('Enter');
  await expect(page.getByRole('alert')).toContainText('https://');
  await page.getByLabel('Redirect URI').fill('https://example.test/x');
  await page.getByLabel('Redirect URI').press('Enter');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await takeScreenshot(page, 'SOC-38-settings');
  await page.evaluate(async () => {
    await window.api.settings.set('facebook.appId', '1234567890');
    await window.api.invoke('secrets:set', {
      ...{ ownerType: 'app', ownerId: 'app', name: 'facebook.app_secret', value: 'secret-9876' },
    });
  });

  await page.getByRole('link', { name: 'Accounts' }).click();
  await button(page, 'Add Threads').click();
  await button(page, 'Post automatically with an App ID instead').click();
  await button(page, 'Connect with Threads').click();
  const row = (name: string) => page.locator('.account').filter({ hasText: name });
  await expect(row('quan.threads').locator('.badge')).toHaveText('Connected');
  await button(page, 'Add Instagram').click();
  await button(page, 'Post automatically with an App ID instead').click();
  await button(page, 'Connect with Facebook').click();
  await button(page, 'Add 1 account').click();
  await expect(row('quan.ca.phe')).toContainText('Instagram · Business');
  await takeScreenshot(page, 'SOC-37-accounts');
  await page.evaluate(async () => {
    const { value } = (await window.api.invoke('accounts:list')) as unknown as {
      value: { accounts: { id: string }[] };
    };
    const rules = { dailyLimit: 10, spacingMinutes: 1, windowStart: '00:00', windowEnd: '23:59' };
    for (const { id } of value.accounts) {
      await window.api.invoke('accounts:setQueueRules', { id, rules });
    }
  });

  const image = join(userData, 'square.png');
  await sharp({ create: { width: 400, height: 400, channels: 3, background: '#39c' } })
    .png()
    .toFile(image);
  await page.evaluate((path) => window.api.invoke('media:import', { paths: [path] }), image);

  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await page.getByRole('link', { name: 'New post' }).click();
  await page.getByLabel('Text').fill('a'.repeat(501));
  await page.getByRole('checkbox', { name: /quan\.threads/ }).check();
  await expect(page.getByTestId('counter')).toHaveText('501 / 500');
  await page.getByRole('checkbox', { name: /quan\.ca\.phe/ }).check();
  await button(page, 'Save draft').click();
  await expect(page.getByText('Instagram needs an image or video')).toBeVisible();
  await expect(page.getByText('too long for Threads')).toBeVisible();
  await takeScreenshot(page, 'SOC-38-too-long');
  await page.getByRole('checkbox', { name: /quan\.ca\.phe/ }).uncheck();
  await page.getByLabel('Text').fill('Xin chào Threads');
  await postNow(page, 'quan\\.threads');
  await expect(page.locator('.post .badge')).toHaveText('Posted');
  expect(facebook.published[0]).toContain('Xin chào Threads');
  expect(facebook.published[1]).toContain('/900/threads_publish');

  // An image post, saved without the media picker.
  const id = await page.evaluate(async () => {
    type Result<T> = { value: T };
    const media = (await window.api.invoke('media:list')) as unknown as Result<{ id: string }[]>;
    const { value } = (await window.api.invoke('accounts:list')) as unknown as Result<{
      accounts: { id: string; platform: string }[];
    }>;
    const saved = (await window.api.invoke('posts:save', {
      ...{ id: null, text: 'Xin chào Instagram', link: '', variations: [] },
      mediaIds: media.value.map((item) => item.id),
      accountIds: value.accounts.flatMap((a) => (a.platform === 'instagram' ? a.id : [])),
    })) as unknown as Result<string>;
    return saved.value;
  });
  await page.evaluate((postId) => (location.hash = `#/posts/${postId}`), id);
  await postNow(page, 'quan\\.ca\\.phe');
  await expect(page.locator('.post .badge')).toHaveText(['Posted', 'Posted']);
  expect(facebook.published[2]).toContain('https://cdn.test/photo.jpg');
  expect(facebook.published[3]).toContain('/178/media_publish');
});
