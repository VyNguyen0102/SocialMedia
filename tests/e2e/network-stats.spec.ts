import { readFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test, type ElectronApplication } from '@playwright/test';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { insertAccounts, seedAccounts, seedDatabase } from './helpers/seed';

let userData: string;
let app: ElectronApplication | undefined;
let proxy: Server | undefined;

test.beforeEach(() => {
  userData = createTempUserData();
});

test.afterEach(async () => {
  await app?.close();
  proxy?.close();
  [app, proxy] = [undefined, undefined];
  removeTempUserData(userData);
});

/** Answers every request itself, so only its users can reach *.test. */
async function startProxy(): Promise<{ port: number; seen: string[] }> {
  const seen: string[] = [];
  const expected = `Basic ${Buffer.from('user:good').toString('base64')}`;
  proxy = createServer((req, res) => {
    const authorized = req.headers['proxy-authorization'] === expected;
    seen.push(
      `${String(req.url)} ${authorized ? 'ok' : 'refused'} ${String(req.headers['user-agent'])}`,
    );
    if (!authorized) {
      res.writeHead(407, { 'proxy-authenticate': 'Basic realm="proxy"' }).end('no');
    } else if (req.url?.includes('echo')) {
      res.end('{"ip":"203.0.113.7"}');
    } else {
      res.writeHead(200, { 'content-type': 'text/html' }).end('<h1>Through the proxy</h1>');
    }
  });
  await new Promise<void>((resolve) => proxy?.listen(0, '127.0.0.1', resolve));
  return { port: (proxy?.address() as AddressInfo).port, seen };
}

test('SOC-12: a proxy and a user agent per account', async () => {
  const { port, seen } = await startProxy();
  seedAccounts(userData, [{ name: 'Lan', type: 'personal' }]);
  app = await launchApp(userData, ['--use-mock-keychain'], {
    SMM_PROXY_TEST_ECHO_URL: 'http://echo.test/',
    SMM_TEST_NO_AUTO_CHECK: '1',
    SMM_TEST_FACEBOOK: JSON.stringify({ loginUrl: 'http://home.test/', cookieDomain: 'home.test' }),
  });
  const page = await app.firstWindow();
  await page.getByRole('button', { name: 'Network' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Proxy').selectOption('http');
  await dialog.getByLabel('Host').fill('abc def');
  await dialog.getByLabel('Port').fill('99999');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog.getByText('Invalid host')).toBeVisible();
  await expect(dialog.getByText('Port must be 1-65535')).toBeVisible();

  await dialog.getByLabel('Host').fill('LocalHost');
  await dialog.getByLabel('Port').fill(String(port));
  await dialog.getByLabel('Username').fill('user');
  await dialog.getByLabel('Password').fill('bad');
  await dialog.getByLabel('User agent').fill('TestUA/1.0');
  await dialog.getByRole('button', { name: 'Test proxy' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Proxy authentication failed');
  await dialog.getByLabel('Password').fill('good');
  await dialog.getByRole('button', { name: 'Test proxy' }).click();
  await expect(dialog.getByRole('status')).toHaveText('External IP: 203.0.113.7');
  await takeScreenshot(page, 'SOC-12-network');
  // The login that worked must not help a wrong one.
  await dialog.getByLabel('Password').fill('bad');
  await dialog.getByRole('button', { name: 'Test proxy' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Proxy authentication failed');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();

  await page.getByRole('button', { name: 'Open', exact: true }).click();
  await page.getByLabel('Address').fill('http://shop.test/');
  await page.getByLabel('Address').press('Enter');
  await expect(page.getByRole('alert')).toContainText('Proxy authentication failed');
  await takeScreenshot(page, 'SOC-12-refused');
  await page.getByRole('link', { name: 'Network settings' }).click();
  await expect(dialog.getByText('Open tabs for this account will reload')).toBeVisible();
  await dialog.getByLabel('Password').fill('good');
  seen.length = 0;
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => seen.join('\n')).toContain('http://shop.test/ ok TestUA/1.0');
  await page.getByRole('link', { name: 'Browser' }).click();
  await expect(page.getByLabel('Address')).toHaveValue('http://shop.test/');
  await expect(page.getByRole('alert')).toBeHidden();
});

test('SOC-34: statistics', async () => {
  const names = ['Cà Phê', 'Shop', 'Trà Sữa'];
  seedDatabase(userData, (db) => {
    insertAccounts(
      db,
      names.map((name, index) => ({ name, ...(index === 0 && { tags: ['VIP'] }) })),
    );
    const ids = db.prepare('SELECT id FROM accounts ORDER BY created_at').pluck().all() as string[];
    let count = 0;
    const add = (account: number, status: string, daysAgo: number): void => {
      const at = new Date(Date.now() - daysAgo * 86_400_000).toISOString();
      const postId = `p${count++}`;
      db.prepare("INSERT INTO posts VALUES (?, 'Hi', '', 'manual', '', '')").run(postId);
      db.prepare(
        `INSERT INTO post_targets (id, post_id, account_id, account_name, status, status_changed_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(`t${count}`, postId, ids[account], names[account], status, at);
    };
    for (let day = 0; day < 20; day++) {
      for (let i = 0; i < (day * 7) % 4; i++) add(0, 'posted', day);
      for (let i = 0; i < (day * 5) % 3; i++) add(1, 'posted', day);
      if (day % 2 === 0) add(2, day === 0 ? 'failed' : 'posted', day);
    }
  });
  app = await launchApp(userData, [], { SMM_TEST_NO_AUTO_CHECK: '1' });
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Posts' }).click();
  await page.getByRole('link', { name: 'Stats' }).click();
  await expect(page.locator('.chart-day')).toHaveCount(7);
  await expect(page.locator('tbody tr')).toHaveCount(3);
  await page.locator('.chart-day').nth(2).hover();
  await expect(page.locator('.chart-tip')).toBeVisible();
  await takeScreenshot(page, 'SOC-34-week');
  await page.getByText('Last 30 days').click();
  await expect(page.locator('.chart-day')).toHaveCount(30);
  await takeScreenshot(page, 'SOC-34-month');
  await page.getByLabel('Tags').selectOption('VIP');
  await expect(page.locator('tbody tr')).toHaveCount(1);

  const target = join(userData, 'out.csv');
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = () => Promise.resolve({ canceled: false, filePath });
  }, target);
  await page.getByRole('button', { name: 'Export CSV' }).click();
  await expect
    .poll(() => {
      try {
        return readFileSync(target, 'utf8').split('\r\n').length;
      } catch {
        return 0;
      }
    })
    .toBe(32);
});
