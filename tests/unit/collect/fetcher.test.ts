import { expect, it, vi } from 'vitest';
import { createFetcher } from '../../../src/main/collect/fetcher';
import { createCollectRepository } from '../../../src/main/collect/repository';
import { createSamplesService } from '../../../src/main/samples/service';
import { useTempDb } from '../helpers/temp-db';
import { setupPosts } from '../helpers/posts';

const { openDb } = useTempDb();
const urlOf = (name: string): string => `https://www.facebook.com/${name}`;

interface FakePage {
  /** Newest first. Post n has n likes. */
  posts: number[];
  /** Opens another address. */
  redirect?: string;
  blocked?: boolean;
  fails?: boolean;
}

function setup(accountNames = ['Lan', 'Minh']) {
  const db = openDb();
  const posts = setupPosts(db);
  const ids = Object.fromEntries(
    accountNames.map((name) => [name, posts.account(name, 'personal')]),
  );
  const idOf = (name: string): string => ids[name] ?? '';
  const samples = createSamplesService(() => db);
  const pages: Record<string, FakePage> = {};
  const bookmarks: { id: string; accountId: string; url: string; name: string }[] = [];
  const excluded: string[] = [];
  const tabs = new Map<string, { url: string; seen: number }>();
  const control = {
    ...{ shown: true, scanOpen: false, loggedOut: '', inUse: '', opened: [] as string[] },
    ...{ closed: [] as string[], instagram: '', scrolls: 0 },
  };
  const range = (from: number, to: number): number[] =>
    Array.from({ length: from - to + 1 }, (_, index) => from - index);

  const pageOf = (accountId: string) => {
    const tab = tabs.get(accountId);
    if (!tab) return null;
    const name = new URL(tab.url).pathname.slice(1);
    const page = pages[name] ?? { posts: [] };
    const evaluate = (script: string): Promise<unknown> => {
      if (page.fails) return Promise.reject(new Error('gone'));
      if (script.includes('.flatMap(')) {
        return Promise.resolve(
          page.posts.slice(0, tab.seen).map((n) => ({
            ...{ element: n, text: `${name} ${String(n)}`, truncated: false, channel: 'Quán' },
            ...{ link: '', day: '', below: '', counts: { likes: String(n) } },
          })),
        );
      }
      if (script.includes('scrollBy')) {
        control.scrolls++;
        const atEnd = tab.seen >= page.posts.length;
        tab.seen += 4;
        const height = Math.min(tab.seen, page.posts.length) * 100;
        return Promise.resolve({ atEnd, height, hidden: false });
      }
      return Promise.resolve(undefined);
    };
    return {
      ...{ platform: 'facebook' as const, page: { evaluate }, url: tab.url, title: name },
      ...{ isOwnLink: () => true, blocked: page.blocked ?? false, shown: control.shown },
    };
  };
  const fetcher = createFetcher({
    ...{ repository: createCollectRepository(() => db), samples, pageOf, pauseMs: 1 },
    accounts: () =>
      accountNames.map((name) => ({
        ...{ id: idOf(name), name, partition: `persist:${name}` },
        platform: control.instagram === name ? ('instagram' as const) : ('facebook' as const),
      })),
    bookmarks: () => bookmarks,
    excluded: () => excluded,
    open: (accountId, url) => {
      const name = new URL(url).pathname.slice(1);
      control.opened.push(name);
      tabs.set(accountId, { url: urlOf(pages[name]?.redirect ?? name), seen: 4 });
      return Promise.resolve();
    },
    hasTab: (accountId) => tabs.has(accountId),
    closeTab: (accountId) => {
      tabs.delete(accountId);
      control.closed.push(accountId);
    },
    isLoggedIn: (accountId) => Promise.resolve(accountId !== idOf(control.loggedOut)),
    isInUse: (accountId) => accountId === idOf(control.inUse),
    isScanOpen: () => control.scanOpen,
    ...{ onChanged: () => undefined, onSaved: () => undefined, logError: () => undefined },
  });
  const bookmark = (account: string, name: string, page?: FakePage) => {
    bookmarks.push({
      id: `b-${account}-${name}`,
      accountId: idOf(account),
      url: urlOf(name),
      name,
    });
    if (page) pages[name] = page;
  };
  const ends = () => vi.waitFor(() => expect(fetcher.get()?.status).toBe('done'), 10_000);
  const pass = async (): Promise<void> => {
    fetcher.start();
    await ends();
  };
  const itemOf = (name: string) => fetcher.get()?.items.find((item) => item.name === name);
  return {
    ...{ db, samples, pages, excluded, tabs, control, fetcher, bookmark, range },
    ...{ ends, pass, itemOf, idOf },
  };
}

it('reads the bookmarks of all accounts: all of a new page, then only new posts', async () => {
  const { pages, control, samples, fetcher, bookmark, range, pass, itemOf, idOf } = setup();
  bookmark('Lan', 'a', { posts: range(30, 1) });
  bookmark('Minh', 'b', { posts: range(10, 1) });
  await pass();
  expect(itemOf('a')).toMatchObject({ status: 'done', first: true, read: 30, added: 6 });
  expect(itemOf('b')).toMatchObject({ status: 'done', first: true, read: 10, added: 2 });
  // Only the tabs that it opened itself are closed.
  expect(control.closed).toEqual([idOf('Lan'), idOf('Minh')]);

  // A pinned old post comes first, and the new ones have few likes.
  const page = pages['a'];
  if (!page) throw new Error('No page');
  page.posts = [3, 500, 499, 498, ...range(30, 1)];
  control.scrolls = 0;
  await pass();
  expect(itemOf('a')).toMatchObject({ status: 'done', first: false, added: 3 });
  // It did not read the whole page again.
  expect(itemOf('a')?.read).toBeLessThan(30);
  expect(itemOf('b')).toMatchObject({ status: 'done', added: 0 });
  expect(samples.list()).toHaveLength(11);
  expect(fetcher.isRunning()).toBe(false);
});

it('skips the rest of an account that needs a login, and can run it again', async () => {
  const { control, fetcher, bookmark, range, pass, ends, itemOf, idOf, tabs } = setup();
  bookmark('Lan', 'a', { posts: range(5, 1) });
  bookmark('Lan', 'c', { posts: range(5, 1) });
  bookmark('Minh', 'b', { posts: range(5, 1) });
  control.loggedOut = 'Lan';
  await pass();
  expect(itemOf('a')).toMatchObject({ status: 'failed', reason: 'login' });
  expect(itemOf('c')).toMatchObject({ status: 'skipped', reason: 'accountStopped' });
  expect(itemOf('b')).toMatchObject({ status: 'done', added: 1 });
  // The user needs the tab to log in.
  expect(tabs.has(idOf('Lan'))).toBe(true);

  control.loggedOut = '';
  control.opened = [];
  fetcher.retry(idOf('Lan'));
  await ends();
  expect(control.opened).toEqual(['a', 'c']);
  expect(fetcher.get()?.items.map(({ status }) => status)).toEqual(['done', 'done', 'done']);
  expect(() => fetcher.retry(idOf('Lan'))).toThrow('Nothing failed');
});

it('goes on after a page that is broken, empty or not there', async () => {
  const { fetcher, bookmark, range, pass } = setup();
  bookmark('Lan', 'broken', { posts: [1], fails: true });
  bookmark('Lan', 'empty', { posts: [] });
  bookmark('Lan', 'home', { posts: [1], redirect: '' });
  bookmark('Lan', 'a', { posts: range(5, 1) });
  await pass();
  expect(fetcher.get()?.items.map(({ status, reason }) => reason ?? status)).toEqual([
    ...['error', 'unavailable', 'unavailable', 'done'],
  ]);
});

it('stopping keeps the new posts, and the next pass leaves no gap', async () => {
  const { pages, control, samples, fetcher, bookmark, range, pass, itemOf } = setup();
  bookmark('Lan', 'a', { posts: range(20, 1) });
  bookmark('Minh', 'b', { posts: range(20, 1) });
  await pass();
  const page = pages['a'];
  if (!page) throw new Error('No page');
  page.posts = range(600, 1);
  fetcher.start();
  await vi.waitFor(() => expect(itemOf('a')?.read).toBeGreaterThan(20));
  fetcher.run('stop');
  expect(itemOf('a')).toMatchObject({ status: 'skipped', reason: 'stopped' });
  expect(itemOf('b')).toMatchObject({ status: 'skipped', reason: 'stopped' });
  const partly = itemOf('a')?.added ?? 0;
  expect(partly).toBeGreaterThan(20);
  const { scrolls } = control;
  await new Promise((done) => setTimeout(done, 30));
  expect(control.scrolls).toBe(scrolls);

  await pass();
  expect(itemOf('a')?.added).toBe(580 - partly);
  expect(samples.list()).toHaveLength(580 + 4 + 4);
});

it('pauses, and waits while the page is hidden', async () => {
  const { control, fetcher, bookmark, range, ends, itemOf } = setup();
  bookmark('Lan', 'a', { posts: range(400, 1) });
  fetcher.start();
  await vi.waitFor(() => expect(itemOf('a')?.read).toBeGreaterThan(0));
  fetcher.run('pause');
  await new Promise((done) => setTimeout(done, 20));
  const { scrolls } = control;
  await new Promise((done) => setTimeout(done, 30));
  expect(control.scrolls).toBe(scrolls);
  control.shown = false;
  fetcher.run('resume');
  await vi.waitFor(() => expect(fetcher.get()?.waiting).toBe(true));
  control.shown = true;
  await ends();
  expect(itemOf('a')).toMatchObject({ read: 400, added: 80 });
});

it('reads a page once, and follows it to its real address', async () => {
  const { bookmark, range, pass, itemOf, control } = setup();
  bookmark('Lan', 'old-name', { posts: [], redirect: 'a' });
  bookmark('Minh', 'a', { posts: range(5, 1) });
  await pass();
  expect(itemOf('old-name')).toMatchObject({ status: 'done', read: 5, added: 1 });
  expect(itemOf('a')).toMatchObject({ status: 'skipped', reason: 'same' });
  await pass();
  expect(itemOf('old-name')).toMatchObject({ first: false, added: 0 });
  expect(control.opened).toEqual(['old-name', 'old-name']);
});

it('leaves out what the user chose, feeds and accounts without bookmarks', async () => {
  const names = ['Lan', 'Minh', 'Mai', 'Shop'];
  const { control, excluded, fetcher, bookmark, range, pass, idOf } = setup(names);
  control.instagram = 'Shop';
  bookmark('Lan', 'a', { posts: range(5, 1) });
  bookmark('Lan', 'c', { posts: range(5, 1) });
  bookmark('Minh', 'b', { posts: range(5, 1) });
  bookmark('Mai', 'home.php');
  excluded.push('b-Lan-c', idOf('Minh'));
  await pass();
  expect(fetcher.get()?.items.map(({ name }) => name)).toEqual(['a']);
  expect(fetcher.get()?.left.map(({ name }) => name)).toEqual(['Mai', 'Shop']);
  expect(
    fetcher.bookmarkStates().map(({ readable, readAt }) => [readable, readAt !== null]),
  ).toEqual([
    ...[
      [true, true],
      [true, false],
      [true, false],
      [false, false],
    ],
  ]);
  excluded.push(idOf('Lan'));
  expect(() => fetcher.start()).toThrow('No bookmark');
});

it('does not disturb a post that is being made, or an open scan', async () => {
  const { control, fetcher, bookmark, range, pass, itemOf } = setup();
  bookmark('Lan', 'a', { posts: range(5, 1) });
  bookmark('Minh', 'b', { posts: range(5, 1) });
  control.scanOpen = true;
  expect(() => fetcher.start()).toThrow('A scan is open');
  control.scanOpen = false;
  control.inUse = 'Lan';
  await pass();
  expect(itemOf('a')).toMatchObject({ status: 'skipped', reason: 'inUse' });
  expect(itemOf('b')).toMatchObject({ status: 'done' });
  expect(control.opened).toEqual(['b']);
});

it('does not bring back a sample that the user deleted', async () => {
  const { samples, bookmark, range, pass } = setup();
  bookmark('Lan', 'a', { posts: range(5, 1) });
  await pass();
  for (const { id } of samples.list()) samples.delete(id);
  await pass();
  expect(samples.list()).toEqual([]);
});
