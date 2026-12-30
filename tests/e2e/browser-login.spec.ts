import { readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import sharp from 'sharp';
import type { Api } from '../../src/shared/ipc/api';
import { READ_META, startFakeMetaSite, type MetaState } from './helpers/fake-meta-site';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';

declare const window: { api: Api };

let userData: string;
let app: ElectronApplication;
let sites: Record<'instagram' | 'threads', Awaited<ReturnType<typeof startFakeMetaSite>>>;

test.beforeEach(async () => {
  userData = createTempUserData();
  sites = {
    instagram: await startFakeMetaSite('instagram'),
    threads: await startFakeMetaSite('threads'),
  };
  app = await launchApp(userData, ['--use-mock-keychain'], {
    SMM_TEST_NO_AUTO_CHECK: '1',
    SMM_TEST_SITES: JSON.stringify({
      instagram: sites.instagram.site,
      threads: sites.threads.site,
    }),
    SMM_ASSISTED_TIMEOUT_MS: '5000',
  });
  await app.evaluate(({ clipboard, shell }) => {
    const record = globalThis as unknown as { copied: string };
    record.copied = '';
    clipboard.writeText = (text) => {
      record.copied = text;
      return Promise.resolve();
    };
    shell.openPath = () => Promise.resolve('');
  });
});

test.afterEach(async () => {
  await app.close().catch(() => undefined);
  sites.instagram.stop();
  sites.threads.stop();
  removeTempUserData(userData);
});

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const row = (page: Page, name: string) => page.locator('.account').filter({ hasText: name });

/** Adds an account and clicks a link in the login window. */
async function add(page: Page, platform: string, name: string, link = 'Log in'): Promise<void> {
  await button(page, `Add ${platform}`).click();
  await page.getByLabel('Display name').fill(name);
  await takeScreenshot(page, `browser-login-${platform}`);
  const opened = app.waitForEvent('window');
  await button(page, 'Continue to login').click();
  const login = await opened;
  await login.getByRole('link', { name: link }).click();
  if (link === 'Log in') await login.waitForEvent('close').catch(() => undefined);
  else {
    await login.getByRole('link', { name: 'Continue' }).waitFor();
    await login.close();
  }
}

/** Saves a post with two images for one account and starts it from the list. */
async function start(page: Page, account: string, text: string): Promise<void> {
  const paths = ['a.png', 'b.png'].map((name) => join(userData, name));
  for (const [index, path] of paths.entries()) {
    const background = index === 0 ? '#39c' : '#c93';
    const image = sharp({ create: { width: 400, height: 400, channels: 3, background } });
    writeFileSync(path, await image.png().toBuffer());
  }
  await page.evaluate(
    async ([files, name, body]) => {
      type Result<T> = { value: T };
      await window.api.invoke('media:import', { paths: files });
      const media = (await window.api.invoke('media:list')) as unknown as Result<{ id: string }[]>;
      const { value } = (await window.api.invoke('accounts:list')) as unknown as Result<{
        accounts: { id: string; name: string }[];
      }>;
      await window.api.invoke('posts:save', {
        ...{ id: null, text: body, link: '', variations: [] },
        mediaIds: media.value.map(({ id }) => id),
        accountIds: value.accounts.flatMap((a) => (a.name === name ? a.id : [])),
      });
    },
    [paths, account, text] as const,
  );
  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await button(page, `Post assisted: ${account}`).click();
}

const website = (): Promise<MetaState> =>
  app.evaluate(({ BrowserWindow }, script) => {
    const [win] = BrowserWindow.getAllWindows();
    const view = win?.contentView.children.find(
      (child) => 'webContents' in child && child.webContents !== win.webContents,
    ) as Electron.WebContentsView;
    return view.webContents.executeJavaScript(script) as Promise<MetaState>;
  }, READ_META);
const copied = () => app.evaluate(() => (globalThis as unknown as { copied: string }).copied);

test('Threads: log in without an App ID, and the post is filled in', async () => {
  const page = await app.firstWindow();
  await add(page, 'Threads', 'Quán Threads');
  await expect(row(page, 'Quán Threads').locator('.badge')).toHaveText('Connected');
  await start(page, 'Quán Threads', 'Xin chào\n\nMời ghé quán');
  const banner = page.locator('.assisted');
  await expect(banner).toContainText('click Post on Threads', { timeout: 12_000 });
  await expect(banner).not.toContainText('clipboard');
  await expect(banner).not.toContainText('missing');
  const state = await website();
  expect(state.text.replace(/\n+/g, '\n').trim()).toBe('Xin chào\nMời ghé quán');
  expect(state).toMatchObject({ publishes: 0 });
  expect([...state.names]).toHaveLength(2);
  expect(await copied()).toBe('');
  await takeScreenshot(page, 'browser-login-threads-review');
  await button(page, 'I posted it').click();
  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await expect(page.locator('.post .badge').first()).toHaveText('Posted');
});

test('Instagram: the files are attached and the caption is handed to the user', async () => {
  const page = await app.firstWindow();
  await add(page, 'Instagram', 'Quán Insta');
  await expect(row(page, 'Quán Insta').locator('.badge')).toHaveText('Connected');
  await takeScreenshot(page, 'browser-login-accounts');
  await start(page, 'Quán Insta', 'Chú thích');
  const banner = page.locator('.assisted');
  await expect(banner).toContainText('Share on Instagram', { timeout: 12_000 });
  await expect(banner).toContainText('click Next until you see the caption box');
  await expect(banner).not.toContainText('missing');
  const state = await website();
  expect(state).toMatchObject({ publishes: 0, nexts: 0 });
  expect(state.names).toHaveLength(2);
  expect(await copied()).toBe('Chú thích');
  await takeScreenshot(page, 'browser-login-instagram-review');
});

test('Instagram: a check and an ended login are noticed', async () => {
  const page = await app.firstWindow();
  await add(page, 'Instagram', 'Cần kiểm tra', 'Need check');
  await expect(row(page, 'Cần kiểm tra').locator('.badge')).toHaveText('Checkpoint');

  await add(page, 'Instagram', 'Quán Insta');
  await expect(row(page, 'Quán Insta').locator('.badge')).toHaveText('Connected');
  // Instagram ends the session, but its user id cookie stays.
  const partitions = readdirSync(join(userData, 'Partitions'));
  await app.evaluate(async ({ session }, names) => {
    for (const name of names) {
      const { cookies } = session.fromPartition(`persist:${name}`);
      for (const { domain } of await cookies.get({ name: 'sessionid' })) {
        await cookies.remove(`http://${domain ?? ''}/`, 'sessionid');
      }
    }
  }, partitions);
  await start(page, 'Quán Insta', 'Chú thích');
  await expect(page.locator('.assisted')).toContainText('Account is logged out');
  expect(await copied()).toBe('');
});
