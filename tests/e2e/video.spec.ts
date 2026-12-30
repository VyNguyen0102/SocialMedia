import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { makeVideo } from '../unit/helpers/video';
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

test('SOC-24: upload a video, and refuse it where it is too long', async () => {
  const clip = makeVideo(join(userData, 'clip.mp4'), { size: '1080x1920', seconds: 5 });
  const rules = join(userData, 'rules.json');
  const rule = {
    ...{ id: 'r', platform: 'facebook', accountType: 'page', postKind: 'video' },
    ...{ sourceUrl: 'https://x.com', limits: { maxDurationSec: 3 } },
  };
  writeFileSync(rules, JSON.stringify([rule]));
  seedAccounts(userData, [{ name: 'Shop' }, { name: 'Lan', type: 'personal' }]);
  const env = { SMM_TEST_NO_AUTO_CHECK: '1', SMM_VIDEO_RULES_PATH: rules };
  app = await launchApp(userData, ['--use-mock-keychain'], env);
  const page = await app.firstWindow();

  await page.getByRole('link', { name: 'Media' }).click();
  await page.getByTestId('media-file-input').setInputFiles([clip]);
  const card = page.locator('.media-grid li');
  await expect(card).toContainText('0:05 · 1080×1920');
  await card.getByRole('button').click();
  const details = page.locator('.media-details');
  await expect(details).toContainText('h264, aac');
  const player = details.locator('video');
  await expect
    .poll(() => player.evaluate((v) => (v as unknown as { duration: number }).duration))
    .toBeCloseTo(5, 0);
  await takeScreenshot(page, 'SOC-24-video');

  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await page.getByRole('link', { name: 'New post' }).click();
  await page.getByRole('button', { name: 'Add media' }).click();
  await page.getByRole('dialog').locator('.media-grid button').click();
  await page.getByRole('dialog').getByRole('button', { name: /^Add/ }).click();
  await page.getByRole('checkbox', { name: /Shop/ }).check();
  await page.getByRole('checkbox', { name: /Lan/ }).check();
  await expect(page.locator('.error-text')).toHaveText('Duration 0:05 exceeds 0:03');
  await expect(page.locator('.warning-text')).toHaveText('Duration 0:05 exceeds 0:03');
  await page.getByLabel('Time to post').fill('2090-01-10T10:00');
  await page.getByRole('button', { name: 'Schedule', exact: true }).click();
  await expect(page.locator('.skipped-list')).toHaveText(/Shop: Duration 0:05 exceeds 0:03/);
  await expect(page.locator('.target-row .badge')).toHaveText(['Scheduled']);
  await takeScreenshot(page, 'SOC-24-refused');
});
