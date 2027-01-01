import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { expect, test, type ElectronApplication } from '@playwright/test';
import type { McpInfo } from '../../src/shared/mcp/types';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { seedAccounts } from './helpers/seed';

let userData: string;
let app: ElectronApplication;
let bridge: ChildProcessWithoutNullStreams | undefined;

test.beforeEach(() => {
  userData = createTempUserData();
  seedAccounts(userData, [{ name: 'Lan', type: 'personal' }]);
});
test.afterEach(async () => {
  bridge?.kill();
  await app.close();
  removeTempUserData(userData);
});

/** Starts the bridge as an AI app does. */
function connect({ command, args, env }: Pick<McpInfo, 'command' | 'args' | 'env'>) {
  const child = spawn(command, args, { env: { ...process.env, ...env } });
  bridge = child;
  const waiting = new Map<number, (result: unknown) => void>();
  createInterface({ input: child.stdout }).on('line', (line) => {
    const { id, result } = JSON.parse(line) as { id: number; result: unknown };
    waiting.get(id)?.(result);
  });
  let last = 0;
  const ask = <T>(method: string, params: object = {}): Promise<T> =>
    new Promise((resolve) => {
      const id = ++last;
      waiting.set(id, resolve as (result: unknown) => void);
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const call = async (name: string, args: object = {}) => {
    const { content, isError } = await ask<{ content: { text: string }[]; isError: boolean }>(
      'tools/call',
      { name, arguments: args },
    );
    return { text: content[0]?.text ?? '', isError };
  };
  return { ask, call };
}

test('an AI app writes samples and plans posts through the connection', async () => {
  app = await launchApp(userData, ['--use-mock-keychain']);
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Connect AI' }).click();
  await expect(page.getByText('The connection is off.')).toBeVisible();
  const setup = JSON.parse((await page.locator('pre').textContent()) ?? '') as {
    mcpServers: Record<string, McpInfo>;
  };
  const server = setup.mcpServers['social-media-manager'];
  if (!server) throw new Error('No server');
  const { ask, call } = connect(server);
  const hello = await ask<{ serverInfo: { name: string } }>('initialize', {
    protocolVersion: '2025-06-18',
  });
  expect(hello.serverInfo.name).toBe('social-media-manager');
  expect((await ask<{ tools: unknown[] }>('tools/list')).tools).toHaveLength(9);
  // Off: the AI gets told what to do. Then it works without starting the bridge again.
  expect(await call('list_accounts')).toMatchObject({ isError: true });
  await page.getByLabel('Let AI apps on this computer use this app').check();
  await expect(page.getByText('No AI app has used it')).toBeVisible();

  const accounts = JSON.parse((await call('list_accounts')).text) as {
    accounts: { id: string; name: string }[];
  };
  expect(accounts.accounts).toMatchObject([{ name: 'Lan', posting: 'manual' }]);
  await expect(page.getByText('Last used at')).toBeVisible();
  await takeScreenshot(page, 'connect');
  const accountIds = accounts.accounts.map(({ id }) => id);
  await call('save_samples', { samples: [{ platform: 'facebook', text: 'Bài mẫu từ AI' }] });
  const made = JSON.parse(
    (await call('create_posts', { posts: [{ text: 'Bài cho tuần tới', accountIds }] })).text,
  ) as { posts: { postId: string }[] };
  const items = made.posts.map(({ postId }) => ({ postId }));
  await page.getByLabel('Let them schedule posts').uncheck();
  await expect.poll(async () => (await call('schedule_posts', { items })).isError).toBe(true);
  await page.getByLabel('Let them schedule posts').check();
  await expect
    .poll(async () => (await call('schedule_posts', { items })).text)
    .toContain('"status":"scheduled"');

  await page.getByRole('link', { name: 'Posts' }).click();
  await expect(page.getByText('Bài cho tuần tới').first()).toBeVisible();
  await page.evaluate("location.hash = '#/posts/samples'");
  await expect(page.getByText('Bài mẫu từ AI').first()).toBeVisible();
});
