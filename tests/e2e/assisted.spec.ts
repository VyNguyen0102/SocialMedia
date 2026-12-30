import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { composerPage, READ_COMPOSER, type ComposerState } from './helpers/fake-composer';
import { startFakeFacebook } from './helpers/fake-facebook';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { insertAccounts, seedDatabase } from './helpers/seed';

const TEXT = 'Chào cả nhà 👋\nHôm nay trời đẹp quá\n\nMời ghé quán';
const LINK = 'https://example.com/menu';
const FULL = `${TEXT}\n\n${LINK}`;
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);
const FILES = ['a.jpg', 'b.png', 'c.mp4'];

let userData: string;
let app: ElectronApplication;
let facebook: Awaited<ReturnType<typeof startFakeFacebook>>;
let targetId: string;
let folder: string;

test.beforeEach(async () => {
  userData = createTempUserData();
  facebook = await startFakeFacebook();
  // Fallback folders lie in the shared temp folder, so each run needs its own id.
  targetId = `e2e-${createHash('sha256').update(userData).digest('hex').slice(0, 12)}`;
  folder = join(tmpdir(), 'smm-assisted', targetId);
});

test.afterEach(async () => {
  await app.close().catch(() => undefined);
  facebook.stop();
  removeTempUserData(userData);
  rmSync(folder, { recursive: true, force: true });
});

/** One post with a link and three files, for Lan's profile and for a page. */
function seed(status = 'scheduled', minutes = 60): void {
  const media = join(userData, 'media');
  mkdirSync(media, { recursive: true });
  seedDatabase(userData, (db) => {
    insertAccounts(db, [{ name: 'Lan', type: 'personal' }, { name: 'Shop' }]);
    db.prepare("INSERT INTO posts VALUES ('p', ?, ?, 'manual', '', '')").run(TEXT, LINK);
    for (const [index, name] of FILES.entries()) {
      writeFileSync(join(media, name), Buffer.concat([PNG, Buffer.from(name)]));
      const video = name.endsWith('.mp4');
      db.prepare(
        `INSERT INTO media (id, kind, file_path, sha256, mime, width, height, size, source,
           original_name, created_at) VALUES (?, ?, ?, ?, ?, 1, 1, 80, 'upload', ?, '')`,
      ).run(name, video ? 'video' : 'image', name, name, video ? 'video/mp4' : 'image/png', name);
      db.prepare("INSERT INTO post_media VALUES ('p', ?, ?, NULL)").run(index, name);
    }
    const insert = db.prepare(
      `INSERT INTO post_targets (id, post_id, account_id, account_name, status, scheduled_at)
       SELECT ?, 'p', id, name, ?, ? FROM accounts WHERE name = ?`,
    );
    insert.run(targetId, status, new Date(Date.now() + minutes * 60_000).toISOString(), 'Lan');
    insert.run(`${targetId}-page`, 'draft', null, 'Shop');
  });
}

async function launch(timeoutMs = 5000): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], {
    ...facebook.env,
    SMM_ASSISTED_TIMEOUT_MS: String(timeoutMs),
  });
  const page = await app.firstWindow();
  await page.getByRole('link', { name: 'Posts', exact: true }).waitFor();
  // Records what the app would show outside its window.
  await app.evaluate(({ shell, clipboard, Notification }) => {
    const record = globalThis as unknown as { opened: string[]; notices: unknown[] };
    record.opened = [];
    record.notices = [];
    shell.openPath = (path) => {
      record.opened.push(path);
      return Promise.resolve('');
    };
    Notification.prototype.show = function (this: Electron.Notification) {
      record.notices.push(this);
    };
    let copied = 'sentinel';
    clipboard.writeText = (text) => {
      copied = text;
      return Promise.resolve();
    };
    clipboard.readText = () => Promise.resolve(copied);
  });
  return page;
}

const outside = () =>
  app.evaluate(async ({ clipboard }) => ({
    copied: await clipboard.readText(),
    opened: (globalThis as unknown as { opened: string[] }).opened,
  }));

/** Reads the website inside the account's tab. */
const composer = (): Promise<ComposerState> =>
  app.evaluate(({ BrowserWindow }, script) => {
    const [win] = BrowserWindow.getAllWindows();
    const view = win?.contentView.children.find(
      (child) => 'webContents' in child && child.webContents !== win.webContents,
    ) as Electron.WebContentsView;
    return view.webContents.executeJavaScript(script) as Promise<ComposerState>;
  }, READ_COMPOSER);

async function start(page: Page): Promise<void> {
  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await page.getByRole('button', { name: 'Post assisted: Lan' }).click();
}

const banner = (page: Page) => page.locator('.assisted');
const review = (page: Page) =>
  expect(banner(page)).toContainText('Review and click Post on Facebook', { timeout: 12_000 });

for (const roles of [true, false]) {
  test(`SOC-15: fills in the post, ${roles ? 'English roles' : 'Vietnamese labels'}`, async () => {
    facebook.setHome(composerPage({ roles }));
    seed();
    const page = await launch();
    await start(page);
    await review(page);
    const state = await composer();
    expect(state.text.replace(/\n+/g, '\n').trim()).toBe(FULL.replace(/\n+/g, '\n'));
    expect(state).toMatchObject({ files: FILES, posts: 0, submits: 0, enters: 0 });
    await expect(banner(page).getByRole('button')).toHaveText(['I posted it', 'Skip', 'Cancel']);
    expect(await outside()).toEqual({ copied: 'sentinel', opened: [] });
    await takeScreenshot(page, `SOC-15-${roles ? 'en' : 'vi'}`);

    await page.getByRole('button', { name: 'I posted it' }).click();
    await expect(banner(page)).toHaveCount(0);
    await page.getByRole('link', { name: 'Posts', exact: true }).click();
    await expect(page.locator('.post .badge').first()).toHaveText('Mixed: 1 draft, 1 posted');
  });
}

test('SOC-15: a post left on the website can be continued, cancelled or deleted', async () => {
  facebook.setHome(composerPage());
  seed('draft');
  const page = await launch();
  const posts = page.getByRole('link', { name: 'Posts', exact: true });
  await start(page);
  await review(page);
  await posts.click();
  await takeScreenshot(page, 'SOC-15-left');
  await page.getByRole('button', { name: 'Continue posting: Lan' }).click();
  await review(page);
  await posts.click();
  await page.getByRole('button', { name: 'Cancel posting: Lan' }).click();
  await expect(page.locator('.post .badge').first()).toHaveText('Draft');

  await page.getByRole('button', { name: 'Post assisted: Lan' }).click();
  await review(page);
  await posts.click();
  await page.locator('.post').getByRole('button', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Delete', exact: true }).click();
  await dialog.getByRole('button', { name: 'Delete anyway' }).click();
  await expect(page.locator('.post')).toHaveCount(0);
  await page.evaluate("location.hash = '#/accounts/browser'");
  await expect(page.locator('.browser-tab')).toHaveCount(1);
  await expect(banner(page)).toHaveCount(0);
});

test('SOC-15: without a composer, the post is handed to the user', async () => {
  facebook.setHome('<h1>Nothing here</h1>');
  seed();
  const page = await launch(500);
  await start(page);
  await review(page);
  await expect(banner(page)).toContainText('The box for a new post was not found');
  expect(await outside()).toEqual({ copied: FULL, opened: [folder] });
  expect(readdirSync(folder)).toEqual(['01.jpg', '02.png', '03.mp4']);
  expect(readFileSync(join(folder, '03.mp4')).toString()).toContain('c.mp4');
  await takeScreenshot(page, 'SOC-15-fallback');
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(banner(page)).toHaveCount(0);
  await expect.poll(() => existsSync(folder)).toBe(false);
});

test('SOC-15: a missing file is named, the others are attached', async () => {
  facebook.setHome(composerPage());
  seed();
  rmSync(join(userData, 'media', 'b.png'));
  const page = await launch();
  await start(page);
  await review(page);
  await expect(banner(page)).toContainText('02.png missing');
  expect((await composer()).files).toEqual(['a.jpg', 'c.mp4']);
  expect(readdirSync(folder)).toEqual(['01.jpg', '03.mp4']);
  expect(await outside()).toEqual({ copied: 'sentinel', opened: [folder] });
});

test('SOC-15: a changed text is noticed', async () => {
  facebook.setHome(composerPage({ lossy: true }));
  seed();
  const page = await launch();
  await start(page);
  await review(page);
  await expect(banner(page)).toContainText('clear the composer and paste');
  expect((await outside()).copied).toBe(FULL);
});

for (const [path, reason] of [
  ['/login', 'Account is logged out'],
  ['/checkpoint/1', 'Account needs a checkpoint check'],
] as const) {
  test(`SOC-15: stops at ${path}`, async () => {
    facebook.setHome({ redirect: path });
    seed();
    const page = await launch();
    await start(page);
    await expect(banner(page)).toContainText(reason);
    expect(await outside()).toEqual({ copied: 'sentinel', opened: [] });
    expect(existsSync(folder)).toBe(false);
    await page.getByRole('link', { name: 'Posts', exact: true }).click();
    await expect(page.locator('.post .badge').first()).toHaveText('Mixed: 1 draft, 1 scheduled');
    await page.getByRole('button', { name: 'Post assisted: Lan' }).click();
    await expect(page.getByRole('alert')).toContainText(reason);
  });
}

test('SOC-15: only personal profiles have the button', async () => {
  seed();
  const page = await launch();
  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  const button = page.getByRole('button', { name: /Post assisted/ });
  await expect(button).toHaveText(['Post assisted: Lan']);
  await takeScreenshot(page, 'SOC-15-list');
  await page.locator('.post').getByRole('link').first().click();
  await expect(page.getByLabel('Text')).toBeVisible();
  await expect(button).toHaveCount(1);
  await takeScreenshot(page, 'SOC-15-editor');
});

test('SOC-31: the reminder opens the post, and the user can snooze or skip', async () => {
  facebook.setHome(composerPage());
  seed('due', -10);
  const page = await launch();
  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await page.evaluate("location.hash = '#/posts/waiting'");
  await page.getByRole('button', { name: 'Snooze 15 min' }).click();
  await expect(page.getByText(/Reminder at/)).toBeVisible();
  await takeScreenshot(page, 'SOC-31-due');
  await page.getByRole('button', { name: 'Post assisted' }).click();
  await review(page);
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(banner(page)).toHaveCount(0);
  await page.getByRole('link', { name: 'Posts', exact: true }).click();
  await expect(page.locator('.post .badge').first()).toHaveText('Mixed: 1 draft, 1 skipped');
});

test('SOC-31: a click on the notification starts the post', async () => {
  facebook.setHome(composerPage());
  // Becomes due shortly after the start, at the next tick.
  seed('scheduled', 0.05);
  const page = await launch();
  await page.waitForTimeout(3500);
  await app.evaluate(({ powerMonitor }) => powerMonitor.emit('resume'));
  const title = await app.evaluate(() => {
    const { notices } = globalThis as unknown as { notices: Electron.Notification[] };
    notices[0]?.emit('click');
    return notices.map((notice) => notice.title);
  });
  expect(title).toEqual(['Time to post on Lan']);
  await review(page);
  expect((await composer()).files).toEqual(FILES);
});
