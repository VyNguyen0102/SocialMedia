/**
 * Measures how well posts can be collected from a real page: does scrolling reach the end,
 * and which numbers and links can be read. It saves no posts, only counts.
 *
 * It has its own browser profile, apart from the app. Build and start it with:
 *   npx vite build --config scripts/collect-probe.vite.ts && npx electron test-results/probe/collect-probe.mjs
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { app, BrowserWindow, dialog, Menu, shell } from 'electron';
import { createSites, isCheckpointUrl, isLoginUrl, isSiteUrl } from '../src/main/accounts/sites';
import { restrictToWeb } from '../src/main/accounts/web-page';
import { createPage } from '../src/main/assisted/page';
import { readPagePosts, showWholePost } from '../src/main/browser/page-posts';
import type { PagePost } from '../src/shared/browser/page-posts';
import { textKey } from '../src/shared/samples/text';

const PAUSE_MS = 1500;
/** Attempts at the bottom of the page without anything new before it counts as the end. */
const END_TRIES = 6;
const END_PAUSE_MS = 2500;

const option = (name: string): string | undefined =>
  process.argv.find((value) => value.startsWith(`--${name}=`))?.slice(name.length + 3);
const testUrl = option('test-url');

app.setName('SMM Collect Probe');
app.setPath('userData', option('profile') ?? join(app.getPath('appData'), 'SMM Collect Probe'));

const sites = createSites({
  loginUrl: 'https://www.facebook.com/login',
  cookieDomain: 'facebook.com',
});

type Post = Omit<PagePost, 'sampleId'>;

/** Share of neighbors whose post number goes down. Near 1: newest first. Null: too few numbers. */
function newestFirst(posts: Post[]): number | null {
  const ids = posts.flatMap(({ link }) => {
    const id = /(?:\/(?:posts|permalink)\/|story_fbid=)(\d+)/.exec(link)?.[1];
    return id === undefined ? [] : [BigInt(id)];
  });
  const pairs = ids.slice(1).map((id, index) => id < (ids[index] ?? 0n));
  return pairs.length < 5 ? null : pairs.filter(Boolean).length / pairs.length;
}

/**
 * Describes the first posts without what people wrote: unknown words become x, long
 * numbers become 0. Shows where the website keeps its numbers and links.
 */
const STRUCTURE = `(() => {
  const KNOWN = new Set(('all reactions tất cả cảm xúc like likes thích comment comments bình luận share shares chia sẻ ' +
    'lượt reply replies trả lời repost reposts đăng lại view views xem thêm see more who reacted to this and others people ' +
    'người khác và đã bày tỏ love haha wow sad angry care yêu buồn phẫn nộ thương leave a write viết send gửi ' +
    'k m b n tr nghìn triệu h d w y giờ ngày phút tuần groups posts permalink photo videos reel php').split(' '));
  const mask = (text) => text.normalize('NFC').slice(0, 200)
    .replace(/\\p{L}+/gu, (word) => (KNOWN.has(word.toLowerCase()) ? word : 'x'))
    .replace(/\\d{7,}/g, '0');
  const address = (href) => {
    if (!URL.canParse(href)) return mask(href);
    const url = new URL(href);
    return mask(url.pathname) + ' ?' + [...url.searchParams.keys()].join(',');
  };
  const posts = [...(globalThis.smmPosts?.elements ?? new Map()).values()]
    .map((reference) => reference.deref()).filter((post) => post?.isConnected).slice(-6);
  return { language: document.documentElement.lang, posts: posts.map((post) => {
    const message = post.querySelector('[data-ad-rendering-role="story_message"], [data-ad-comet-preview="message"], [data-ad-preview="message"]');
    const lines = [];
    for (const element of [post, ...post.querySelectorAll('*')]) {
      if (message?.contains(element)) continue;
      // Only what comes after the text: the counts and buttons.
      if (message && !(message.compareDocumentPosition(element) & 4)) continue;
      const own = [...element.childNodes].filter((node) => node.nodeType === 3).map((node) => node.data).join(' ').trim();
      const line = { tag: element.tagName.toLowerCase() };
      if (own) line.text = mask(own);
      if (element.getAttribute('role')) line.role = element.getAttribute('role');
      for (const name of ['aria-label', 'title', 'data-ad-rendering-role'])
        if (element.getAttribute(name)) line[name] = mask(element.getAttribute(name));
      if (element.getAttribute('href')) line.href = address(element.href?.baseVal ?? element.href);
      if (Object.keys(line).length === 1) continue;
      if (element.getClientRects().length === 0) line.hidden = true;
      if (element.closest('[role="article"]') !== post.closest('[role="article"]')) line.inComment = true;
      lines.push(line);
    }
    return { marked: Boolean(message), role: post.getAttribute('role'), numbered: post.hasAttribute('aria-posinset'),
      innerText: message ? undefined : 'no marked message', lines: lines.slice(0, 120),
      below: mask(post.innerText.slice(message ? Math.max(0, post.innerText.indexOf(message.innerText)) + message.innerText.length : 0)).split('\\n').slice(0, 40) };
  }) };
})()`;

async function describe(win: BrowserWindow): Promise<unknown> {
  const page = createPage(win.webContents);
  const url = win.webContents.getURL();
  const platform = isSiteUrl(sites.threads, url) ? 'threads' : 'facebook';
  if (testUrl === undefined && !isSiteUrl(sites[platform], url)) {
    throw new Error('Hãy mở một trang Facebook hoặc Threads trước.');
  }
  // Gives the post elements their numbers.
  await readPagePosts(page, platform, () => false, true);
  return { platform, ...((await page.evaluate(STRUCTURE)) as object) };
}

async function measure(win: BrowserWindow, max: number, isStopped: () => boolean) {
  const contents = win.webContents;
  const page = createPage(contents);
  const startUrl = contents.getURL();
  const platform = isSiteUrl(sites.threads, startUrl) ? 'threads' : 'facebook';
  const site = sites[platform];
  const isOwn = (url: string): boolean => testUrl !== undefined || isSiteUrl(site, url);
  if (!isOwn(startUrl)) throw new Error('Hãy mở một trang Facebook hoặc Threads trước.');

  const posts = new Map<string, Post>();
  const keyOfText = new Map<string, string>();
  const expanded = { tried: 0, done: 0 };
  let [steps, mostOnPage, tries, longestStepMs, hiddenSteps] = [0, 0, 0, 0, 0];
  let lastHeight = 0;
  let end = '';
  const startedAt = Date.now();

  while (end === '') {
    const stepAt = Date.now();
    const url = contents.getURL();
    if (isCheckpointUrl(site, url) || isLoginUrl(site, url)) {
      end = 'login or checkpoint';
      break;
    }
    if (new URL(url).pathname !== new URL(startUrl).pathname) {
      end = 'another page was opened';
      break;
    }
    const before = posts.size;
    let read = await readPagePosts(page, platform, isOwn, true);
    mostOnPage = Math.max(mostOnPage, read.length);
    const isNew = ({ link, channel, text }: Post): boolean =>
      !(link !== '' && posts.has(link)) && !keyOfText.has(`${channel}\n${textKey(text)}`);
    for (const post of read.filter((item) => item.truncated && isNew(item))) {
      if (isStopped()) break;
      expanded.tried++;
      if (await showWholePost(page, platform, post.element, post.text)) expanded.done++;
    }
    read = await readPagePosts(page, platform, isOwn, true);
    for (const post of read) {
      const textId = `${post.channel}\n${textKey(post.text)}`;
      const key =
        (posts.has(post.link) ? post.link : keyOfText.get(textId)) ?? (post.link || textId);
      // A post that comes again is cut off again; the whole text stays.
      if (!post.truncated || (posts.get(key)?.truncated ?? true)) posts.set(key, post);
      keyOfText.set(textId, key);
    }
    longestStepMs = Math.max(longestStepMs, Date.now() - stepAt);

    const place = (await page.evaluate(`(() => {
      const root = document.scrollingElement;
      const atEnd = root.scrollTop + innerHeight >= root.scrollHeight - 50;
      scrollBy(0, innerHeight * 0.8);
      return { atEnd, height: root.scrollHeight, hidden: document.hidden };
    })()`)) as { atEnd: boolean; height: number; hidden: boolean };
    steps++;
    if (place.hidden) hiddenSteps++;
    const grew = posts.size > before || place.height > lastHeight;
    lastHeight = place.height;
    tries = place.atEnd && !grew ? tries + 1 : 0;
    if (isStopped()) end = 'stopped';
    else if (posts.size >= max) end = 'limit';
    else if (tries >= END_TRIES) end = 'end of page';
    win.setTitle(`Đang đo: ${String(posts.size)} bài, ${String(steps)} lần cuộn`);
    if (end === '') await sleep(tries > 0 ? END_PAUSE_MS : PAUSE_MS);
  }

  // Is a missing number really zero? Looks at the posts that are still on the page.
  const buttons = await page.evaluate(`(() => {
    const marks = [...document.querySelectorAll('[data-ad-rendering-role="like_button"]')];
    const bare = marks.filter((mark) => !/\\d/.test((mark.closest('[role="button"]') ?? mark).innerText));
    const postOf = (mark) => { let e = mark; for (let i = 0; i < 12 && e.parentElement; i++) { e = e.parentElement;
      if (e.querySelector('[data-ad-rendering-role="story_message"]')) return e; } return e; };
    const sort = [...document.querySelectorAll('[role="button"], h2, span')].map((e) => e.innerText?.trim() ?? '')
      .find((text) => /^(new posts|most relevant|recent activity|bài viết mới|phù hợp nhất|hoạt động gần đây)/i.test(text));
    return { likeButtons: marks.length, likeButtonsWithoutNumber: bare.length,
      withoutNumberButSomeoneReacted: bare.filter((mark) => postOf(mark).querySelector('[role="toolbar"] [aria-label*=":"]')).length,
      sort: sort?.slice(0, 40) ?? null };
  })()`);
  const all = [...posts.values()];
  const count = (test: (post: Post) => boolean): number => all.filter(test).length;
  const perText = new Set(all.map(({ text }) => textKey(text))).size;
  return {
    ...{ platform, kind: new URL(startUrl).pathname.split('/')[1] === 'groups' ? 'group' : 'page' },
    ...{ end, seconds: Math.round((Date.now() - startedAt) / 1000), steps, hiddenSteps },
    ...{ posts: all.length, mostOnPage, longestStepMs, differentTexts: perText },
    withLikes: count(({ metrics }) => metrics.likes !== null),
    withComments: count(({ metrics }) => metrics.comments !== null),
    withShares: count(({ metrics }) => metrics.shares !== null),
    withoutLikesAndComments: count(
      ({ metrics }) => metrics.likes === null && metrics.comments === null,
    ),
    withLink: count(({ link }) => link !== ''),
    withName: count(({ channel }) => channel !== ''),
    withDay: count(({ publishedOn }) => publishedOn !== null),
    stillCutOff: count(({ truncated }) => truncated),
    expanded,
    newestFirst: newestFirst(all),
    buttons,
  };
}

async function start(): Promise<void> {
  await app.whenReady();
  const win = new BrowserWindow({
    ...{ width: 1200, height: 900, title: 'SMM Collect Probe' },
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true },
  });
  const contents = win.webContents;
  win.on('page-title-updated', (event) => event.preventDefault());
  restrictToWeb(contents, () => sites.facebook.homeUrl);
  // The next start opens the same page again.
  const lastPage = join(app.getPath('userData'), 'last-page.txt');
  const remember = (): void => {
    if (testUrl === undefined && isSiteUrl(sites.facebook, contents.getURL())) {
      writeFileSync(lastPage, contents.getURL());
    }
  };
  contents.on('did-navigate', remember);
  contents.on('did-navigate-in-page', remember);
  const reports = join(app.getPath('userData'), 'reports');
  let running = false;
  let stopped = false;

  const run = async (name: string, job: () => Promise<unknown>): Promise<void> => {
    if (running) return;
    running = true;
    stopped = false;
    try {
      const report = JSON.stringify(await job(), null, 2);
      mkdirSync(reports, { recursive: true });
      writeFileSync(
        join(reports, `${name}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`),
        report,
      );
      console.log(report);
      if (testUrl === undefined)
        await dialog.showMessageBox(win, { message: 'Đã đo xong', detail: report.slice(0, 1500) });
    } catch (err) {
      console.error(err);
      if (testUrl === undefined) dialog.showErrorBox('Không đo được', String(err));
    }
    running = false;
    if (!win.isDestroyed()) win.setTitle('SMM Collect Probe');
  };
  const scan = (max: number): Promise<void> =>
    run('measure', () => measure(win, max, () => stopped || win.isDestroyed()));
  const structure = (): Promise<void> => run('structure', () => describe(win));
  const open = (url: string) => (): void => void contents.loadURL(url).catch(() => undefined);

  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: 'appMenu' },
      { role: 'editMenu' },
      {
        label: 'Mở trang',
        submenu: [
          { label: 'Facebook', click: open(sites.facebook.homeUrl) },
          { label: 'Threads', click: open(sites.threads.homeUrl) },
          { label: 'Quay lại', click: () => contents.navigationHistory.goBack() },
          {
            label: 'Nhóm này, bài mới nhất trước',
            click: () => {
              const url = new URL(contents.getURL());
              if (!url.pathname.startsWith('/groups/')) return;
              url.searchParams.set('sorting_setting', 'CHRONOLOGICAL');
              open(url.href)();
            },
          },
        ],
      },
      {
        label: 'Đo',
        submenu: [
          { label: 'Đo trang này, tối đa 100 bài', click: () => void scan(100) },
          { label: 'Đo trang này đến hết', click: () => void scan(Infinity) },
          { label: 'Ghi cấu trúc bài (che nội dung)', click: () => void structure() },
          { label: 'Dừng', click: () => (stopped = true) },
          { type: 'separator' },
          { label: 'Mở thư mục kết quả', click: () => void shell.openPath(reports) },
        ],
      },
    ]),
  );
  app.on('window-all-closed', () => app.quit());
  const again = process.argv.includes('--structure-again');
  const loaded = contents
    .loadURL(
      option('url') ??
        testUrl ??
        (existsSync(lastPage) ? readFileSync(lastPage, 'utf8') : sites.facebook.homeUrl),
    )
    .catch(() => undefined);
  // Facebook may keep loading for minutes.
  await Promise.race([loaded, sleep(15_000)]);
  if (again) {
    // The page that was measured last, a few screens down.
    await sleep(5000);
    for (let step = 0; step < 6; step++) {
      await createPage(contents).evaluate('scrollBy(0, innerHeight * 0.8)');
      await sleep(PAUSE_MS);
    }
    console.log('reading', contents.isLoading());
    await (process.argv.includes('--measure') ? scan(Number(option('max') ?? 25)) : structure());
    app.quit();
  } else if (testUrl !== undefined) {
    await structure();
    if (!process.argv.includes('--structure-only')) await scan(Infinity);
    app.quit();
  }
}

void start();
