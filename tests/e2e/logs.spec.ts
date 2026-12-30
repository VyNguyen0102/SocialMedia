import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { Api } from '../../src/shared/ipc/api';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

declare const window: { api: Api; setTimeout(run: () => void): void };

let userData: string;
let app: ElectronApplication;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app.close();
  removeTempUserData(userData);
});

async function openLogs(): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain']);
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Settings' }).click();
  await page.getByRole('link', { name: 'Logs' }).click();
  return page;
}
const logText = () => readFileSync(join(userData, 'logs/app.log'), 'utf8');

test('TC-4, TC-5, TC-7: errors of the page are logged without secrets', async () => {
  const page = await openLogs();
  await page.evaluate(async () => {
    await window.api.secrets.set({
      ...{ ownerType: 'app', ownerId: 'app', name: 'test', value: 'my-custom-secret-42' },
    });
    window.setTimeout(() => {
      // Put together here, so that secret scanners do not take it for a real key.
      throw new Error(`sync ${['sk', 'abc123456'].join('-')}`);
    });
    window.setTimeout(() => void Promise.reject(new Error('async my-custom-secret-42')));
  });
  await expect.poll(logText).toMatch(/\[error\] \[renderer\] Error: sync \*\*\*\n\s+at /);
  await expect
    .poll(logText)
    .toMatch(/\[error\] \[renderer\] Unhandled rejection: Error: async \*\*\*/);
  expect(logText()).not.toMatch(/abc123456|my-custom-secret/);

  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByLabel('Level').selectOption('error');
  const rows = page.locator('.log-list li');
  await expect(rows).toHaveCount(2);
  await rows.last().locator('summary').click();
  await expect(rows.last().locator('pre')).toBeVisible();
  await takeScreenshot(page, 'SOC-6-logs');
  await page.getByLabel('Level').selectOption('debug');
  await expect(page.getByText('No log entries')).toBeVisible();
});

test('TC-8, TC-9: open the folder and show unreadable files', async () => {
  mkdirSync(join(userData, 'logs/app.1.log'), { recursive: true });
  writeFileSync(join(userData, 'logs/app.log'), 'broken\n');
  const page = await openLogs();
  await expect(page.getByRole('alert')).toContainText('Could not read log file: EISDIR');
  await expect(page.getByText('1 malformed line skipped')).toBeVisible();
  await expect(page.locator('.log-list')).toContainText('Started version');

  const opened = await app.evaluateHandle(({ shell }) => {
    const paths: string[] = [];
    shell.openPath = (path) => Promise.resolve(paths.push(path) > 1 ? 'No app' : '');
    return paths;
  });
  await page.getByRole('button', { name: 'Open log folder' }).click();
  await expect.poll(() => opened.jsonValue()).toEqual([join(userData, 'logs')]);
  await page.getByRole('button', { name: 'Open log folder' }).click();
  await expect(page.getByText('Could not open log folder: No app')).toBeVisible();
});
