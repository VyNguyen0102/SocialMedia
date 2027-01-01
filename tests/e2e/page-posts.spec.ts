import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { startFakeFacebook } from './helpers/fake-facebook';
import { facebookFeed, THREADS_FEED } from './helpers/fake-feed';
import { createTempUserData, launchApp, removeTempUserData } from './helpers/launch';
import { takeScreenshot } from './helpers/screenshot';
import { seedAccounts } from './helpers/seed';

let userData: string;
let app: ElectronApplication;
let facebook: Awaited<ReturnType<typeof startFakeFacebook>>;
let origin: string;

test.beforeEach(async () => {
  userData = createTempUserData();
  facebook = await startFakeFacebook();
  origin = new URL(JSON.parse(facebook.env.SMM_TEST_FACEBOOK).loginUrl as string).origin;
});

test.afterEach(async () => {
  await app.close();
  facebook.stop();
  removeTempUserData(userData);
});

async function launch(): Promise<Page> {
  app = await launchApp(userData, ['--use-mock-keychain'], {
    ...facebook.env,
    SMM_TEST_SITES: JSON.stringify({
      threads: { homeUrl: `${origin}/`, loginUrl: `${origin}/login`, domains: ['127.0.0.1'] },
    }),
  });
  return app.firstWindow();
}

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function open(page: Page, name: string): Promise<void> {
  await page.getByRole('link', { name: 'List' }).click();
  await button(
    page.locator('.account').filter({ hasText: name }) as unknown as Page,
    'Open',
  ).click();
  await expect(page.locator('.browser-tab[data-active]')).toContainText(name);
}

const inPage = (code: string): Promise<unknown> =>
  app.evaluate(({ BrowserWindow }, script) => {
    const [win] = BrowserWindow.getAllWindows();
    const view = win?.contentView.children.find(
      (child) =>
        'webContents' in child && child.webContents !== win.webContents && child.getVisible(),
    ) as Electron.WebContentsView;
    return view.webContents.executeJavaScript(script) as Promise<unknown>;
  }, code);

test('posts of a page are listed while scrolling and saved as samples', async () => {
  facebook.setHome(facebookFeed(origin));
  seedAccounts(userData, [{ name: 'Lan', type: 'personal' }]);
  const page = await launch();
  await open(page, 'Lan');
  await button(page, 'Show posts').click();
  const panel = page.getByRole('complementary', { name: 'Posts on this page' });
  const posts = panel.getByRole('listitem');
  await expect(posts).toHaveCount(2);
  await expect(posts.nth(0)).toContainText('Shop Lan');
  await expect(posts.nth(0)).toContainText('Likes: 1,200 · Comments: 34 · Shares: 5');

  // The first post leaves the page, but stays in the list.
  await inPage('scrolled()');
  await expect(posts).toHaveCount(3);
  await expect(posts.nth(2)).toContainText('Likes: 11,000 · Comments: 113 · Shares: 208');
  await expect(posts.nth(2)).toContainText('Bài nền màu');
  await posts.nth(0).getByRole('button', { name: 'Save as sample' }).click();
  await expect(posts.nth(0)).toContainText('Saved. Open');

  // The whole text is opened first. Nothing else on the page is clicked.
  await posts.nth(1).getByRole('button', { name: 'Save as sample' }).click();
  await expect(posts.nth(1)).toContainText('Saved. Open');
  await expect(posts.nth(1)).toContainText('Phần còn lại 100%');
  await expect(posts.nth(1)).not.toContainText('See less');
  expect(await inPage('clicks')).toEqual(['more']);
  await takeScreenshot(page, 'page-posts');

  await posts.nth(0).getByRole('link', { name: 'Saved. Open' }).click();
  await expect(page.getByLabel('Text of the post')).toHaveValue('Bài ngắn');
  await expect(page.getByLabel('Page or person')).toHaveValue('Shop Lan');
  await expect(page.getByLabel('Link to the original')).toHaveValue(`${origin}/groups/1/posts/11/`);
  await expect(page.getByLabel('Likes')).toHaveValue('1200');
});

test('posts of Threads have their day and numbers', async () => {
  facebook.setHome(THREADS_FEED);
  seedAccounts(userData, [
    { name: 'Quán', platform: 'threads', type: 'personal' },
    { name: 'Ảnh', platform: 'instagram', type: 'personal' },
  ]);
  const page = await launch();
  await open(page, 'Quán');
  await button(page, 'Show posts').click();
  const post = page.locator('.page-posts li');
  await expect(post).toHaveCount(1);
  await expect(post).toContainText('quan.cf');
  await expect(post).toContainText('Likes: 1,234 · Comments: 7');
  await button(page, 'Save as sample').click();
  await post.getByRole('link', { name: 'Saved. Open' }).click();
  await expect(page.getByLabel('Text of the post')).toHaveValue('Dòng một\nDòng hai #x');
  await expect(page.getByLabel('Posted on')).toHaveValue('2026-01-05');
});

test('bookmarks belong to one account and stay after a restart', async () => {
  facebook.setHome(facebookFeed(origin));
  seedAccounts(userData, [
    { name: 'Lan', type: 'personal' },
    { name: 'Minh', type: 'personal' },
  ]);
  let page = await launch();
  await open(page, 'Minh');
  await open(page, 'Lan');
  await expect(page.getByLabel('Address')).toHaveValue(`${origin}/`);
  const bar = () => page.getByRole('navigation', { name: 'Bookmarks' });
  await expect
    .poll(async () => {
      await button(page, '☆ Bookmark').click();
      const name = await page.getByLabel('Bookmark name').inputValue();
      if (name !== 'Hội Mẹ Bỉm') await button(page, 'Cancel').click();
      return name;
    })
    .toBe('Hội Mẹ Bỉm');
  await button(page, 'Save').click();
  await expect(bar().getByRole('button')).toHaveText(['Hội Mẹ Bỉm']);
  await takeScreenshot(page, 'bookmarks');

  await page.getByLabel('Address').fill(`${origin}/groups`);
  await page.getByLabel('Address').press('Enter');
  await expect(page.getByLabel('Address')).toHaveValue(`${origin}/groups`);
  await app.close();
  page = await launch();
  await page.getByRole('link', { name: 'Browser' }).click();
  await button(page, 'Hội Mẹ Bỉm').click();
  await expect(page.getByLabel('Address')).toHaveValue(`${origin}/`);

  await page
    .locator('.browser-tab')
    .filter({ hasText: 'Minh' })
    .getByRole('button')
    .first()
    .click();
  await expect(bar().getByRole('button')).toHaveCount(0);
  await page.locator('.browser-tab').filter({ hasText: 'Lan' }).getByRole('button').first().click();
  await button(page, '★ Edit bookmark').click();
  await button(page, 'Remove').click();
  await expect(bar().getByRole('button')).toHaveCount(0);
});
