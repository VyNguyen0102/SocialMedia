import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { SAMPLE_COLUMNS } from '../../src/shared/samples/import';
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

const launch = () =>
  launchApp(userData, ['--use-mock-keychain'], {
    ...{ SMM_TEST_NO_AUTO_CHECK: '1', SMM_TEST_NO_RELAUNCH: '1' },
  });

async function openSamples(): Promise<Page> {
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Posts', exact: true }).first().click();
  await page.getByRole('link', { name: 'Samples', exact: true }).click();
  return page;
}

async function add(page: Page, text: string, platform = 'Facebook'): Promise<void> {
  await page.getByRole('link', { name: 'Add sample' }).click();
  await page.getByLabel('Text of the post').fill(text);
  await page.getByLabel('Platform').selectOption(platform);
}

// No AI provider is set up in any of these tests.
test('samples stay in the library and can be found, edited and deleted', async () => {
  const image = join(userData, 'proof.png');
  await sharp({ create: { width: 300, height: 200, channels: 3, background: '#39c' } })
    .png()
    .toFile(image);
  app = await launch();
  let page = await openSamples();
  await expect(page.getByText('No sample posts yet')).toBeVisible();

  await add(page, 'Đừng mua kem chống nắng nếu chưa đọc bài này.\nMình đã sai 3 năm.');
  await page.getByLabel('Page or person').fill('Shop Mẹ Bống');
  await page.getByLabel('Posted on').fill('2026-01-05');
  await page.getByLabel('Link to the original').fill('not a link');
  await page.getByLabel('Views').fill('12.000');
  await page.getByLabel('Likes').fill('many');
  await page.getByLabel('Tags').fill('trend Tết, review');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText('Enter a valid http or https link');
  await expect(page.getByRole('alert')).toContainText('Numbers must be whole');
  await page.getByLabel('Link to the original').fill('https://facebook.com/1');
  await page.getByLabel('Likes').fill('340');
  await page.getByRole('button', { name: 'Add images' }).click();
  await page.getByTestId('media-file-input').setInputFiles([image]);
  await page.getByRole('button', { name: 'Add 1' }).click();
  await expect(page.getByAltText('proof.png')).toBeVisible();
  await takeScreenshot(page, 'samples-editor');
  await page.getByRole('button', { name: 'Save' }).click();

  const rows = page.locator('.sample');
  await expect(rows).toContainText(['Views: 12,000 · Likes: 340']);
  await add(page, 'Tin nhanh cuối tuần', 'Threads');
  await page.getByRole('button', { name: 'Save' }).click();
  await add(page, 'Ba lỗi khi chụp ảnh sản phẩm');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(rows).toHaveCount(3);

  // The library is still there after a restart.
  await app.close();
  app = await launch();
  page = await openSamples();
  const again = page.locator('.sample');
  await expect(again).toHaveCount(3);
  await page.getByLabel('Search samples').fill('chong nang');
  await expect(again).toHaveCount(1);
  await page.getByLabel('Search samples').fill('');
  await page.getByLabel('Platform').selectOption('Threads');
  await expect(again).toContainText(['Tin nhanh']);
  await page.getByLabel('Platform').selectOption('All platforms');
  await page.getByLabel('Tag', { exact: true }).selectOption('review');
  await expect(again).toHaveCount(1);
  await again.getByRole('button', { name: 'Add to favorites' }).click();
  await page.getByLabel('Tag', { exact: true }).selectOption('All tags');
  await expect(again).toHaveCount(3);
  await takeScreenshot(page, 'samples-list');
  await page.getByLabel('Favorites only').check();
  await expect(again).toHaveCount(1);

  await again.locator('.post-link').click();
  await expect(page.getByLabel('Views')).toHaveValue('12000');
  await page.getByLabel('Note').fill('good first line');
  await page.getByRole('button', { name: 'Save' }).click();
  await page.getByLabel('Search samples').fill('first line');
  await expect(again).toHaveCount(1);
  await page.getByLabel('Search samples').fill('');

  await again.filter({ hasText: 'Tin nhanh' }).getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(again).toHaveCount(2);
});

test('a repeated sample updates the saved one', async () => {
  app = await launch();
  const page = await openSamples();
  await add(page, 'Same text');
  await page.getByLabel('Page or person').fill('Shop');
  await page.getByRole('button', { name: 'Save' }).click();
  await add(page, ' same  TEXT ');
  await page.getByLabel('Likes').fill('9');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText('already in the library');
  await takeScreenshot(page, 'samples-duplicate');
  await page.getByRole('button', { name: 'Update saved sample' }).click();
  const rows = page.locator('.sample');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Shop');
  await expect(rows).toContainText('Likes: 9');
});

test('samples are part of a backup', async () => {
  app = await launch();
  let page = await openSamples();
  await add(page, 'Keep me');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.sample')).toHaveCount(1);
  const file = join(userData, 'test.smmbackup');
  await app.evaluate(({ dialog }, path) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: path });
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, file);
  const openBackup = async () => {
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('link', { name: 'Backup' }).click();
  };
  await openBackup();
  await page.getByRole('button', { name: 'Export backup' }).click();
  await expect(page.getByRole('status')).toContainText('test.smmbackup');

  await openSamples();
  await page.locator('.sample').getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.locator('.sample')).toHaveCount(0);

  await openBackup();
  await page.getByRole('button', { name: 'Choose backup file' }).click();
  const closed = app.waitForEvent('close');
  await page.getByRole('button', { name: 'Replace and restart' }).click();
  await closed;
  app = await launch();
  page = await openSamples();
  await expect(page.locator('.sample')).toContainText('Keep me');
});

test('a workbook gives winners and losers, and the rules can be changed', async () => {
  const source = join(userData, 'samples.xlsx');
  const write = async (best: number) => {
    const book = new ExcelJS.Workbook();
    book.addWorksheet('Samples').addRows([
      [...SAMPLE_COLUMNS],
      ...[best, 110, 100, 100, 100, 40].map((likes, index) => {
        const cells: Partial<Record<string, string | number>> = {
          ...{ text: `Post ${String(index + 1)}`, platform: 'Facebook', channel: 'Shop', likes },
        };
        return SAMPLE_COLUMNS.map((column) => cells[column] ?? '');
      }),
      ['No numbers', 'Facebook'],
      ['Broken', 'TikTok'],
    ]);
    await book.xlsx.writeFile(source);
  };
  await write(240);
  app = await launch();
  await app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = () => Promise.resolve({ canceled: false, filePaths: [path] });
  }, source);
  const page = await openSamples();
  const importFile = async (summary: string, done: string) => {
    await page.getByRole('link', { name: 'Import from Excel' }).click();
    await page.getByRole('button', { name: 'Choose Excel file' }).click();
    await expect(page.getByRole('heading', { name: summary })).toBeVisible();
    await expect(page.getByText('Use Facebook or Threads: TikTok')).toBeVisible();
    await takeScreenshot(page, 'samples-import');
    await page.getByRole('button', { name: 'Import 7 valid rows' }).click();
    await expect(page.getByRole('status')).toHaveText(done);
    await page.getByRole('link', { name: 'Show samples' }).click();
  };
  await importFile('7 new, 0 updated, 1 with errors', '7 added, 0 updated.');

  const badge = (text: string) =>
    page.locator('.sample').filter({ hasText: text }).locator('[data-result]');
  await expect(badge('Post 1')).toHaveText('Average');
  await expect(badge('Post 6')).toHaveText('Loser');
  await expect(badge('No numbers')).toHaveText('Not enough data');

  await page.getByRole('button', { name: 'Winner rules' }).click();
  await page.getByLabel('Winner from').fill('0');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('alert')).toContainText('Check the numbers');
  await page.getByLabel('Winner from').fill('2,2');
  await takeScreenshot(page, 'samples-rules');
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click();
  await expect(badge('Post 1')).toHaveText('Winner');
  await takeScreenshot(page, 'samples-results');

  // The rules are saved, and the same file with new numbers updates the samples.
  await write(150);
  await importFile('0 new, 7 updated, 1 with errors', '0 added, 7 updated.');
  await expect(page.locator('.sample')).toHaveCount(7);
  await expect(badge('Post 1')).toHaveText('Average');
  await page.getByRole('button', { name: 'Winner rules' }).click();
  await expect(page.getByLabel('Winner from')).toHaveValue('2.2');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();

  await page.locator('.sample').filter({ hasText: 'Post 6' }).locator('.post-link').click();
  // The form has a field with the same name as the filter of the list.
  await expect(page.getByRole('heading', { name: 'Edit sample' })).toBeVisible();
  await page.getByLabel('Result').selectOption('Winner');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.sample')).toHaveCount(7);
  await page.getByLabel('Result').selectOption('Winner');
  await expect(page.locator('.sample')).toHaveCount(1);
  await expect(page.locator('.sample')).toContainText('set by you');
});
