import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import type { Database } from 'better-sqlite3';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { insertAccounts, seedDatabase } from './helpers/seed';

let userData: string;
let app: ElectronApplication;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app.close().catch(() => undefined);
  removeTempUserData(userData);
});

async function launch(): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], { SMM_TEST_NO_AUTO_CHECK: '1' });
  return app.firstWindow();
}

/** The month after this one, so that every day lies ahead. */
const now = new Date();
const next = (day: number, hour = 9) => new Date(now.getFullYear(), now.getMonth() + 1, day, hour);
const dayName = (date: Date) => `${date.getMonth() + 1}/${date.getDate()}`;

function addTarget(
  db: Database,
  { text, account, status, time }: { text: string; account: string; status: string; time?: Date },
): void {
  db.prepare(
    `INSERT INTO posts (id, text, link, source, created_at, updated_at)
     VALUES (?, ?, '', 'manual', '', '')`,
  ).run(text, text);
  const at = time?.toISOString() ?? null;
  db.prepare(
    `INSERT INTO post_targets
       (id, post_id, account_id, account_name, status, scheduled_at, posted_at, last_error)
     SELECT ?, ?, id, name, ?, ?, ?, ? FROM accounts WHERE name = ?`,
  ).run(
    ...[text, text, status, at, status === 'posted' ? at : null],
    ...[status === 'failed' ? 'Too many calls' : null, account],
  );
}

test('SOC-30: month and week views, dragging, limits and filters', async () => {
  seedDatabase(userData, (db) => {
    insertAccounts(db, [{ name: 'Shop' }, { name: 'Cafe' }, { name: 'Spa' }]);
    db.prepare(`UPDATE accounts SET settings = ? WHERE name = 'Shop'`).run(
      JSON.stringify({
        ...{
          queue: { dailyLimit: 1, spacingMinutes: 60, windowStart: '08:00', windowEnd: '22:00' },
        },
      }),
    );
    addTarget(db, { text: 'Move me', account: 'Shop', status: 'scheduled', time: next(10) });
    addTarget(db, { text: 'Full day', account: 'Shop', status: 'scheduled', time: next(15) });
    addTarget(db, { text: 'Done', account: 'Cafe', status: 'posted', time: next(11) });
    addTarget(db, { text: 'Broken', account: 'Spa', status: 'failed', time: next(11, 10) });
    addTarget(db, { text: 'My draft', account: 'Cafe', status: 'draft' });
  });
  const page = await launch();
  await page.getByRole('link', { name: 'Calendar' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  const day = (date: Date) => page.locator(`[data-day="${dayName(date)}"]:not([data-outside])`);
  const item = (text: string) => page.locator('.calendar-item').filter({ hasText: text });

  await expect(day(next(10)).locator('.calendar-item')).toHaveText([/09:00 Move me/]);
  await expect(day(next(11)).locator('.calendar-item')).toHaveCount(2);
  await takeScreenshot(page, 'SOC-30-month');

  await item('Move me').dragTo(day(next(12)));
  await expect(day(next(12)).locator('.calendar-item')).toHaveText([/09:00 Move me/]);

  await item('Move me').dragTo(day(next(15)));
  await expect(page.locator('.skipped-list')).toContainText('Shop: Daily limit 1 reached.');
  await expect(day(next(12)).locator('.calendar-item')).toHaveCount(1);
  await takeScreenshot(page, 'SOC-30-refused');

  await expect(item('Done')).toHaveAttribute('draggable', 'false');
  await item('Done').dragTo(day(next(20)));
  await expect(day(next(11)).locator('.calendar-item')).toHaveCount(2);
  await item('Broken').dragTo(day(next(21)));
  await expect(day(next(21)).locator('[data-status="scheduled"]')).toHaveCount(1);

  await page.getByRole('combobox', { name: 'Account' }).selectOption('Spa');
  await expect(page.locator('.calendar-item')).toHaveText([/Broken/]);
  await page.getByRole('combobox', { name: 'Account' }).selectOption('');

  // The week that starts the month after next has the first days of that month.
  await page.getByRole('button', { name: 'Week' }).click();
  await page.getByRole('button', { name: 'Next' }).click();
  const slots = page.locator('.week-slots').nth(2);
  await slots.evaluate((element) => element.closest('.week')?.scrollTo(0, 48 * 12));
  await page.locator('.draft-item').dragTo(slots, { targetPosition: { x: 20, y: 48 * 14 + 5 } });
  await expect(slots.locator('.calendar-item')).toHaveText([/14:00 My draft/]);
  await expect(page.locator('.draft-item')).toHaveCount(0);
  await takeScreenshot(page, 'SOC-30-week');
});

test('SOC-33: status list with retry, log and bulk actions', async () => {
  seedDatabase(userData, (db) => {
    insertAccounts(db, [{ name: 'Shop' }, { name: 'Expired', status: 'token_expired' }]);
    addTarget(db, { text: 'Unsure', account: 'Shop', status: 'failed', time: next(10) });
    db.prepare("UPDATE post_targets SET last_error_code = 'UNKNOWN_RESULT'").run();
    addTarget(db, { text: 'Locked', account: 'Expired', status: 'failed', time: next(10) });
    addTarget(db, { text: 'By hand', account: 'Shop', status: 'posted', time: next(1) });
    addTarget(db, { text: 'Waiting', account: 'Shop', status: 'scheduled', time: next(20) });
    addTarget(db, { text: 'Old draft', account: 'Shop', status: 'draft' });
    db.prepare(
      `INSERT INTO publish_attempts (target_id, account_name, attempted_at, result, error_code, error_message)
       VALUES ('Unsure', 'Shop', '2027-01-01T08:00:00.000Z', 'failed', 'UNKNOWN_RESULT', 'Lost answer')`,
    ).run();
  });
  const page = await launch();
  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await page.getByRole('link', { name: 'Status' }).click();
  await expect(page.getByRole('tab')).toHaveText([
    ...['All 5', 'Draft 1', 'Scheduled 1', 'Due 0', 'Overdue 0', 'Posted 1', 'Failed 2'],
    'Skipped 0',
  ]);
  await takeScreenshot(page, 'SOC-33-status');
  const row = (text: string) => page.locator('tbody tr').filter({ hasText: text });
  await expect(row('By hand')).toContainText('Posted manually');
  await expect(row('By hand').getByRole('link', { name: 'Edit post' })).toHaveCount(0);

  await page.getByRole('tab', { name: 'Failed' }).click();
  await expect(row('Locked').getByRole('button', { name: 'Retry now' })).toBeDisabled();
  await expect(row('Locked').getByRole('link', { name: 'Reconnect account' })).toBeVisible();
  await row('Unsure').getByRole('button', { name: 'View log' }).click();
  await expect(page.getByRole('dialog')).toContainText('Lost answer');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
  await row('Unsure').getByRole('button', { name: 'Retry now' }).click();
  await expect(page.getByRole('dialog')).toContainText('Retrying can post it twice.');
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(row('Unsure').locator('.badge')).toHaveText('Failed');

  await page.getByRole('tab', { name: 'All' }).click();
  await page.getByRole('checkbox', { name: 'Select all on this page' }).check();
  const bulk = page.getByRole('toolbar');
  await bulk.getByRole('button', { name: 'Reschedule' }).click();
  await page.getByLabel('Time to post').fill('2020-01-01T10:00');
  await page.getByRole('dialog').getByRole('button', { name: 'Reschedule' }).click();
  await expect(page.getByRole('alert')).toHaveText('Choose a future time');
  await page.getByLabel('Time to post').fill('2090-01-01T10:00');
  await page.getByRole('dialog').getByRole('button', { name: 'Reschedule' }).click();
  await expect(page.getByRole('dialog', { name: '2 rescheduled, 3 skipped' })).toBeVisible();
  await takeScreenshot(page, 'SOC-33-bulk');
  await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

  await page.getByRole('checkbox', { name: 'Shop: Old draft' }).check();
  await bulk.getByRole('button', { name: 'Delete drafts' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete' }).click();
  await expect(page.getByRole('tab', { name: 'Draft' })).toHaveText('Draft 0');
  await page
    .getByRole('navigation', { name: 'Posts' })
    .getByRole('link', { name: 'Posts' })
    .click();
  await expect(page.locator('.post')).toHaveCount(5);
});
