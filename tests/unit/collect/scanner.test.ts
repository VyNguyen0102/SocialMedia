import { expect, it, vi } from 'vitest';
import { createCollectRepository } from '../../../src/main/collect/repository';
import type { ScanPage } from '../../../src/main/collect/reader';
import { createScanner } from '../../../src/main/collect/scanner';
import { createSamplesService } from '../../../src/main/samples/service';
import { useTempDb } from '../helpers/temp-db';
import { setupPosts } from '../helpers/posts';

const { openDb } = useTempDb();
const URL = 'https://www.facebook.com/quan';

/** A page that shows two more posts after every scroll. Post n has n likes. */
function setup(count = 10) {
  const db = openDb();
  const accountId = setupPosts(db).account('Lan', 'personal');
  const samples = createSamplesService(() => db);
  const repository = createCollectRepository(() => db);
  const site = {
    ...{ url: URL, blocked: false, shown: true, hidden: false, fails: false, expands: true },
    ...{ seen: 2, scrolls: 0, count, texts: new Map<number, string>(), cutOff: new Set<number>() },
  };
  const textOf = (n: number) => site.texts.get(n) ?? `Bài số ${String(n)}`;
  const evaluate = (script: string): Promise<unknown> => {
    if (site.fails) return Promise.reject(new Error('gone'));
    if (script.includes('scrollTo(0, 0)')) site.seen = 2;
    else if (script.includes('moreButton(post)?.click()')) {
      if (site.expands) site.cutOff.clear();
      return Promise.resolve(site.expands);
    } else if (script.includes('.flatMap(')) {
      const shown = Array.from(
        { length: Math.min(site.seen, site.count) },
        (_, index) => index + 1,
      );
      return Promise.resolve(
        shown.map((n) => ({
          ...{ element: n, text: textOf(n), truncated: site.cutOff.has(n), channel: 'Quán' },
          ...{ link: '', day: '', below: '', counts: { likes: String(n) } },
        })),
      );
    } else if (script.includes('scrollBy')) {
      site.scrolls++;
      const atEnd = site.seen >= site.count;
      if (!site.hidden) site.seen += 2;
      const height = Math.min(site.seen, site.count) * 100;
      return Promise.resolve({ atEnd, height, hidden: site.hidden });
    }
    return Promise.resolve(undefined);
  };
  const open = vi.fn((_id: string, url: string) => {
    site.url = url;
    return Promise.resolve();
  });
  const create = () =>
    createScanner({
      ...{ repository, samples, open, pauseMs: 1 },
      pageOf: (): ScanPage => ({
        ...{ platform: 'facebook', page: { evaluate }, url: site.url, title: 'Quán' },
        ...{ isOwnLink: () => true, blocked: site.blocked, shown: site.shown },
      }),
      ...{ onChanged: () => undefined, onSaved: () => undefined, logError: () => undefined },
    });
  const scanner = create();
  const start = (percent = 20, max: number | null = null) =>
    scanner.start(accountId, { percent, max });
  const reaches = (status: string, from = scanner) =>
    vi.waitFor(() => expect(from.get()?.status).toBe(status));
  const texts = () =>
    samples
      .list()
      .map(({ text }) => text)
      .sort();
  return { db, site, samples, scanner, create, start, reaches, texts, open, accountId };
}

it('reads to the end, saves the best 20%, and saves nothing twice', async () => {
  const { scanner, samples, start, reaches, texts, db } = setup();
  await start();
  await reaches('done');
  expect(scanner.get()?.result).toMatchObject({ read: 10, chosen: 2, added: 2, updated: 0 });
  expect(texts()).toEqual(['Bài số 10', 'Bài số 9']);
  expect(db.prepare('SELECT COUNT(*) FROM collected_posts').pluck().get()).toBe(10);

  const [first] = samples.list();
  if (!first) throw new Error('No sample');
  samples.delete(first.id);
  await scanner.run('close');
  await start();
  await reaches('done');
  // The one that the user deleted does not come back.
  expect(scanner.get()?.result).toMatchObject({ added: 0, updated: 1, skipped: 1 });
  expect(texts()).toHaveLength(1);
  expect(db.prepare('SELECT COUNT(*) FROM collected_posts').pluck().get()).toBe(10);
});

it('keeps a sample with the same text from someone else', async () => {
  const { samples, scanner, start, reaches } = setup(2);
  const input = {
    ...{ id: null, platform: 'facebook' as const, text: 'bài  SỐ 2', channel: 'Minh', link: '' },
    ...{ publishedOn: null, note: 'Hay', tags: [], imageIds: [], manualResult: null },
    ...{ analysis: { labels: {}, quotes: {}, skeleton: '' }, recordedOn: null },
    metrics: { views: null, likes: 77, comments: null, shares: null },
  };
  samples.save(input, false);
  await start();
  await reaches('done');
  expect(scanner.get()?.result).toMatchObject({ chosen: 1, added: 0, skipped: 1 });
  expect(samples.list()).toMatchObject([{ channel: 'Minh', note: 'Hay', metrics: { likes: 77 } }]);
});

it('stops at the number of posts the user set', async () => {
  const { scanner, start, reaches } = setup(50);
  await start(50, 5);
  await reaches('done');
  expect(scanner.get()?.result).toMatchObject({ read: 5, chosen: 3, added: 3 });
});

it('does not save a post whose whole text cannot be read', async () => {
  const { site, scanner, start, reaches, texts } = setup();
  site.cutOff.add(10);
  site.expands = false;
  await start();
  await reaches('done');
  expect(scanner.get()?.result).toMatchObject({ added: 1, unsaved: [{ text: 'Bài số 10' }] });
  expect(texts()).toEqual(['Bài số 9']);
});

it('pauses for a login, another page or errors, and goes on', async () => {
  const { site, scanner, start, reaches, open } = setup(200);
  await start();
  site.blocked = true;
  await reaches('paused');
  expect(scanner.get()?.reason).toBe('login');
  const { scrolls } = site;
  await new Promise((done) => setTimeout(done, 30));
  expect(site.scrolls).toBe(scrolls);

  site.blocked = false;
  await scanner.run('resume');
  site.url = 'https://www.facebook.com/khac';
  await reaches('paused');
  expect(scanner.get()?.reason).toBe('moved');
  await scanner.run('resume');
  expect(open).toHaveBeenLastCalledWith(expect.anything(), URL);

  site.fails = true;
  await reaches('paused');
  expect(scanner.get()?.reason).toBe('error');
  site.fails = false;
  site.count = 20;
  await scanner.run('resume');
  await reaches('done');
});

it('a hidden page is not taken for the end', async () => {
  const { site, scanner, start, reaches } = setup();
  await start();
  site.hidden = true;
  await vi.waitFor(() => expect(scanner.get()?.waiting).toBe(true));
  await new Promise((done) => setTimeout(done, 60));
  expect(scanner.get()?.status).toBe('running');
  site.hidden = false;
  await reaches('done');
  expect(scanner.get()?.result?.read).toBe(10);
});

it('a stopped scan can be saved, also after a restart, or discarded', async () => {
  const { scanner, create, start, reaches, texts, db, accountId } = setup(400);
  await start();
  await vi.waitFor(() => expect(scanner.get()?.read).toBeGreaterThan(10));
  await expect(start()).rejects.toThrow('A scan is open');
  await scanner.run('stop');
  const read = scanner.get()?.read ?? 0;

  const next = create();
  expect(next.get()).toMatchObject({ status: 'stopped', reason: 'interrupted', read, accountId });
  await next.run('save');
  expect(next.get()?.result?.added).toBe(Math.ceil(read / 5));
  expect(texts()).toHaveLength(Math.ceil(read / 5));
  await next.run('close');

  await next.start(accountId, { percent: 20, max: null });
  await vi.waitFor(() => expect(next.get()?.read).toBeGreaterThan(read));
  await next.run('stop');
  await next.run('discard');
  expect(next.get()).toBeNull();
  // Only what the saved scan has seen is known.
  expect(db.prepare('SELECT COUNT(*) FROM collected_posts').pluck().get()).toBe(read);
  await reaches('stopped');
});

it('refuses pages and options that make no sense', async () => {
  const { site, scanner, start } = setup();
  await expect(start(0)).rejects.toThrow('options');
  await expect(start(20, 0)).rejects.toThrow('options');
  site.url = 'https://www.facebook.com/';
  await expect(start()).rejects.toThrow('no posts');
  expect(scanner.get()).toBeNull();
});
