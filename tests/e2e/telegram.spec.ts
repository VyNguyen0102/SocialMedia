import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

test('SOC-32: Telegram settings and test message', async () => {
  const requests: { path: string; body: string }[] = [];
  let answer = { ok: false, description: 'Unauthorized' } as object;
  const server = createServer((request, response) => {
    let body = '';
    request.on('data', (chunk: Buffer) => (body += chunk.toString()));
    request.on('end', () => {
      requests.push({ path: request.url ?? '', body });
      response.writeHead('description' in answer ? 401 : 200).end(JSON.stringify(answer));
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const userData = createTempUserData();
  const app = await launchApp(userData, ['--use-mock-keychain'], {
    SMM_TEST_NO_AUTO_CHECK: '1',
    SMM_TEST_TELEGRAM: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
  });
  try {
    const page = await app.firstWindow();
    await page.getByRole('link', { name: 'Settings' }).click();
    await page.getByRole('link', { name: 'Notifications' }).click();
    const send = page.getByRole('button', { name: 'Send test message' });
    await send.click();
    await expect(page.getByRole('alert')).toHaveText('Save the bot token and the chat ID first');
    await page.getByRole('checkbox', { name: 'Send messages to Telegram' }).check();
    await page.getByLabel('Bot token').fill('12345:test-token-6789');
    await page.getByLabel('Bot token').press('Enter');
    await expect(page.getByTestId('secret-status')).toContainText('****6789');
    await page.getByLabel('Chat ID').fill('42');
    await page.getByLabel('Chat ID').press('Enter');
    await expect(page.getByText('Saved', { exact: true })).toHaveCount(2);

    await send.click();
    await expect(page.getByRole('alert')).toHaveText('Unauthorized');
    answer = { ok: true };
    await send.click();
    await expect(page.getByText('Sent', { exact: true })).toBeVisible();
    expect(requests).toHaveLength(2);
    expect(decodeURIComponent(requests[1]?.path ?? '')).toBe(
      '/bot12345:test-token-6789/sendMessage',
    );
    expect(JSON.parse(requests[1]?.body ?? '')).toMatchObject({ chat_id: '42' });
    await takeScreenshot(page, 'SOC-32-settings');
  } finally {
    await app.close();
    server.closeAllConnections();
    server.close();
    removeTempUserData(userData);
  }
});
