import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import sharp from 'sharp';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

let userData: string;
let app: ElectronApplication;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app.close();
  removeTempUserData(userData);
});

test('SOC-13: upload, duplicates, rejected files, filters and deletion', async () => {
  const file = async (name: string, width: number, height: number, color: string) => {
    const path = join(userData, name);
    await sharp({ create: { width, height, channels: 3, background: color } })
      .png()
      .toFile(path);
    return path;
  };
  const beach = await file('Bãi biển.png', 1600, 1200, '#39c');
  const forest = await file('forest.png', 400, 800, '#363');
  const text = join(__dirname, 'media.spec.ts');

  app = await launchApp(userData);
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Media' }).click();
  await expect(page.getByText('No media yet')).toBeVisible();
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    page.getByRole('button', { name: 'Upload' }).click(),
  ]);
  await chooser.setFiles([beach]);
  const cards = page.locator('.media-grid li');
  await expect(cards).toHaveText([/Bãi biển\.png1600×1200 · [\d.]+ KB/]);

  await page.getByTestId('media-file-input').setInputFiles([beach, forest, text]);
  await expect(page.getByRole('status')).toContainText('1 added, 1 duplicate, 1 rejected');
  await expect(page.getByRole('status')).toContainText('media.spec.ts: Invalid image file');
  await expect(cards).toHaveCount(2);
  await expect(page.locator('[data-highlighted]')).toHaveText([/Bãi biển/]);

  // The pictures really load through media://.
  await cards.filter({ hasText: 'forest' }).click();
  const details = page.getByRole('complementary', { name: 'Details' });
  for (const [image, width] of [
    [details.locator('img'), 400],
    [cards.first().locator('img'), 160],
  ] as const) {
    await expect
      .poll(() => image.evaluate((img) => (img as { naturalWidth?: number }).naturalWidth))
      .toBe(width);
  }
  await takeScreenshot(page, 'SOC-13-library');

  await page.getByRole('searchbox').fill('bai bien');
  await expect(cards).toHaveText([/Bãi biển/]);
  await page.getByLabel('Source').selectOption('generated');
  await expect(page.getByText('No media matches')).toBeVisible();
  await page.getByLabel('Source').selectOption('all');
  await cards.first().click();
  await details.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(cards).toHaveCount(0);
  await page.getByRole('searchbox').fill('');
  await expect(cards).toHaveText([/forest/]);
});
