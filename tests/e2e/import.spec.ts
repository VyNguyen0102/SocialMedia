import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import ExcelJS from 'exceljs';
import { IMPORT_COLUMNS } from '../../src/shared/import/columns';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { seedAccounts } from './helpers/seed';

test('SOC-19, 20: imports a workbook and a chatbot answer', async () => {
  const userData = createTempUserData();
  seedAccounts(userData, [{ name: 'Shop A', tags: ['sale'] }, { name: 'Shop B' }]);
  const source = join(userData, 'posts.xlsx');
  const report = join(userData, 'report.xlsx');
  const book = new ExcelJS.Workbook();
  book
    .addWorksheet('Posts')
    .addRows([
      [...IMPORT_COLUMNS],
      ['From Excel', '', '', '#sale', '2030-01-31 09:00'],
      ['Broken', 'nope', '', 'Nobody', ''],
    ]);
  await book.xlsx.writeFile(source);

  const app = await launchApp(userData, [], { SMM_TEST_NO_AUTO_CHECK: '1' });
  try {
    await app.evaluate(
      ({ dialog }, paths) => {
        dialog.showOpenDialog = () =>
          Promise.resolve({ canceled: false, filePaths: [paths.source] });
        dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath: paths.report });
      },
      { source, report },
    );
    const page = await app.firstWindow();
    await page.getByRole('link', { name: 'Posts' }).click();
    await page.getByRole('link', { name: 'Import from Excel' }).click();
    await page.getByRole('button', { name: 'Choose Excel file' }).click();
    await expect(page.getByRole('heading', { name: '1 valid, 1 with errors' })).toBeVisible();
    await expect(page.getByText('No account with this name: Nobody')).toBeVisible();
    await takeScreenshot(page, 'SOC-19-check');
    await page.getByRole('button', { name: 'Download error report' }).click();
    await expect.poll(() => existsSync(report)).toBe(true);
    await page.getByRole('button', { name: 'Import 1 valid row' }).click();
    await expect(page.getByRole('status')).toContainText('1 post created.');

    await page.getByText('Prompt for chatbot').click();
    await page.getByLabel('Topic (optional)').fill('Tea');
    await page.getByRole('checkbox', { name: 'Shop B' }).check();
    await takeScreenshot(page, 'SOC-20-prompt');
    await page.getByText('Paste answer').first().click();
    const row = ['From chatbot\\nsecond line', '', '', 'Shop B', ''].join('\t');
    await page
      .getByRole('textbox', { name: 'Paste answer' })
      .fill(`Here:\n\`\`\`\n${IMPORT_COLUMNS.join('\t')}\n${row}\n\`\`\``);
    await page.getByRole('button', { name: 'Check and import' }).click();
    await page.getByRole('button', { name: 'Import 1 valid row' }).click();
    await page.getByRole('link', { name: 'Show posts' }).click();
    await expect(page.getByRole('link', { name: /From chatbot/ })).toBeVisible();
    await expect(page.locator('.post').filter({ hasText: 'From Excel' })).toContainText(
      'Scheduled',
    );
  } finally {
    await app.close();
    removeTempUserData(userData);
  }
});
