import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import sharp from 'sharp';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { insertAccounts, seedAccounts, seedDatabase } from './helpers/seed';

let userData: string;
let app: ElectronApplication;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app.close();
  removeTempUserData(userData);
});

async function openPosts(): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], { SMM_TEST_NO_AUTO_CHECK: '1' });
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  return page;
}

test('TC-1, TC-2, TC-5: write a draft with media and targets, reopen and delete it', async () => {
  seedAccounts(userData, [
    { name: 'Shop', tags: ['Food'] },
    { name: 'Cafe', tags: ['Food', 'Drinks'] },
    { name: 'Lan', type: 'personal' },
  ]);
  const files = ['red', 'blue'].map((color) => join(userData, `${color}.png`));
  for (const file of files) {
    const background = file.includes('red') ? 'red' : 'blue';
    await sharp({ create: { width: 60, height: 60, channels: 3, background } }).toFile(file);
  }

  const page = await openPosts();
  await page.getByRole('link', { name: 'New post' }).click();
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('alert')).toHaveText('Add text, media or link');
  await page.getByLabel('Text').fill('Khuyến mãi 😀');
  await expect(page.getByTestId('counter')).toHaveText('12');

  // Upload in the picker; the new pictures are selected right away.
  await page.getByRole('button', { name: 'Add media' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByTestId('media-file-input').setInputFiles(files);
  await dialog.getByRole('button', { name: 'Add 2' }).click();
  const pictures = page.locator('.post-media img');
  const order = () => pictures.evaluateAll((all) => all.map((img) => img.getAttribute('alt')));
  expect(await order()).toEqual(['red.png', 'blue.png']);
  await pictures.last().dragTo(pictures.first());
  expect(await order()).toEqual(['blue.png', 'red.png']);

  await page.getByRole('checkbox', { name: /Lan/ }).check();
  await page.getByRole('button', { name: 'Food' }).click();
  await expect(page.getByText('Post to (3)')).toBeVisible();
  await expect(page.getByTestId('counter')).toHaveText('12 / 63,206');
  await takeScreenshot(page, 'SOC-14-editor');
  await page.getByRole('button', { name: 'Save draft' }).click();

  const row = page.locator('.post');
  await expect(row).toContainText('Khuyến mãi 😀');
  await expect(row).toContainText('3 targets');
  await expect(row.locator('.badge')).toHaveText('Draft');
  await row.getByRole('link').click();
  await expect(page.getByLabel('Text')).toHaveValue('Khuyến mãi 😀');
  await expect(pictures).toHaveCount(2);
  expect(await order()).toEqual(['blue.png', 'red.png']);

  await page.getByRole('button', { name: 'Delete' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByText('No posts yet')).toBeVisible();
});

test('a post whose accounts all have their own text needs no common text', async () => {
  seedAccounts(userData, [{ name: 'Shop' }]);
  const page = await openPosts();
  await page.getByRole('link', { name: 'New post' }).click();
  await page.getByRole('checkbox', { name: /Shop/ }).check();
  await page.getByRole('tab', { name: 'Shop' }).click();
  await page.getByLabel('Text', { exact: true }).fill('Only for the shop');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.locator('.post')).toHaveCount(1);
});

test('TC-6: the counter turns red and blocks saving', async () => {
  seedAccounts(userData, [{ name: 'Shop' }]);
  const page = await openPosts();
  await page.getByRole('link', { name: 'New post' }).click();
  await page.getByLabel('Text').fill('a'.repeat(63_207));
  await expect(page.getByTestId('counter')).toHaveText('63,207');
  await page.getByRole('checkbox', { name: /Shop/ }).check();
  await expect(page.getByTestId('counter')).toHaveText('63,207 / 63,206');
  await expect(page.getByTestId('counter')).toHaveAttribute('data-over', 'true');
  await page.getByRole('button', { name: 'Save draft' }).click();
  await expect(page.getByRole('alert')).toHaveText('The text is too long for Facebook');
});

test('TC-7, TC-9: mixed statuses, locked content and confirmed deletion', async () => {
  seedDatabase(userData, (db) => {
    insertAccounts(db, [{ name: 'A' }, { name: 'B' }, { name: 'C' }]);
    db.exec(`INSERT INTO posts VALUES ('p', 'Old post', '', 'manual', '', '2026-01-01T00:00:00Z');
      INSERT INTO post_targets (id, post_id, account_id, account_name, status)
      SELECT id, 'p', id, name, CASE name WHEN 'C' THEN 'failed' ELSE 'posted' END FROM accounts;`);
  });
  const page = await openPosts();
  await expect(page.locator('.post .badge')).toHaveText('Mixed: 2 posted, 1 failed');
  await takeScreenshot(page, 'SOC-14-list');
  await page.locator('.post').getByRole('link').click();
  await expect(page.getByText('content is read-only')).toBeVisible();
  await expect(page.getByLabel('Text')).toHaveJSProperty('readOnly', true);
  await expect(page.getByRole('checkbox', { name: /^A/ })).toBeDisabled();
  await page.getByRole('checkbox', { name: /^C/ }).uncheck();
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.locator('.post .badge')).toHaveText('Posted');

  await page.getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete' }).click();
  await expect(dialog).toContainText('2 posted');
  await dialog.getByRole('button', { name: 'Delete anyway' }).click();
  await expect(page.getByText('No posts yet')).toBeVisible();
});
