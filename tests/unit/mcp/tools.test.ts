import { expect, it } from 'vitest';
import { createMcpTools } from '../../../src/main/mcp/tools';
import { createSamplesService } from '../../../src/main/samples/service';
import type { Fetch } from '../../../src/shared/collect/fetch';
import { NO_ANALYSIS } from '../../../src/shared/samples/analysis';
import { DEFAULT_RESULT_RULES } from '../../../src/shared/samples/result';
import { useTempDb } from '../helpers/temp-db';
import { setupPosts } from '../helpers/posts';

const { openDb } = useTempDb();

function setup() {
  const db = openDb();
  const made = setupPosts(db);
  const samples = createSamplesService(() => db);
  const allowed = { schedule: true, risk: true };
  const calls: string[] = [];
  let fetch: Fetch | null = null;
  const tools = createMcpTools({
    ...{ accounts: made.accounts, samples, posts: made.posts, targets: made.targets },
    fetcher: {
      get: () => fetch,
      start: () => {
        calls.push('fetch');
        fetch = { status: 'running', startedAt: 'now', waiting: true, items: [], left: [] };
      },
    },
    resultRules: () => DEFAULT_RESULT_RULES,
    canSchedule: () => allowed.schedule,
    riskAccepted: () => allowed.risk,
    showBrowser: () => calls.push('browser'),
    onSamplesChanged: () => calls.push('samples'),
    onPostsChanged: () => calls.push('posts'),
    now: () => made.clock.now,
  });
  /** The answer as data. */
  const call = async (name: string, args: unknown = {}) => {
    const { text, isError } = await tools(name, args);
    if (isError) throw new Error(text);
    return JSON.parse(text) as Record<string, never> & {
      posts: Record<string, string>[];
      samples: Record<string, unknown>[];
    };
  };
  const real = (text: string, likes: number, channel = 'Quán') =>
    samples.save(
      {
        ...{ id: null, platform: 'facebook', text, channel, link: '', note: '', tags: [] },
        ...{ publishedOn: '2026-12-20', imageIds: [], manualResult: null, recordedOn: null },
        ...{ analysis: NO_ANALYSIS, metrics: { views: null, likes, comments: 1, shares: null } },
      },
      false,
    );
  return { ...made, samples, allowed, calls, call, real };
}

it('reads real samples with their numbers, and leaves out those of an AI', async () => {
  const { call, real } = setup();
  for (let n = 1; n <= 6; n++) real(`Bài ${String(n)}`, n === 3 ? 900 : n);
  await call('save_samples', {
    samples: [{ platform: 'facebook', text: 'Của AI', tags: ['trend'] }],
  });
  const top = await call('list_samples', { sort: 'engagement', limit: 2 });
  expect(top).toMatchObject({
    total: 6,
    samples: [{ text: 'Bài 3', likes: 900, result: 'win' }, {}],
  });
  expect(await call('list_samples', { query: 'BÀI 4' })).toMatchObject({ total: 1 });
  expect(await call('list_samples', { publishedSince: '2026-12-21' })).toMatchObject({ total: 0 });
  expect(await call('list_samples', { savedSince: '2099-01-01T00:00:00Z' })).toMatchObject({
    total: 0,
  });
  const all = await call('list_samples', { includeAi: 'yes', query: 'của ai' });
  expect(all.samples[0]).toMatchObject({ tags: ['AI', 'trend'], likes: null, result: null });
});

it('makes drafts, schedules them by the rules, and takes them back', async () => {
  const { call, account, clock, calls } = setup();
  const page = account('Trang');
  const lan = account('Lan', 'personal');
  const { posts } = await call('create_posts', {
    posts: [
      { text: 'Một', accountIds: [page, lan] },
      { text: 'Hai', accountIds: [page] },
    ],
  });
  const [one = '', two = ''] = posts.map(({ postId }) => postId);
  expect(await call('list_posts', { status: 'draft' })).toMatchObject({ total: 3 });

  const at = new Date(clock.now.getTime() + 60 * 60_000).toISOString();
  const planned = await call('schedule_posts', { items: [{ postId: one, at }] });
  expect(planned.posts).toMatchObject([
    { accountName: 'Trang', posting: 'automatic', status: 'scheduled', scheduledAt: at },
    { accountName: 'Lan', posting: 'manual', status: 'scheduled', scheduledAt: at },
  ]);
  // Too close to the other post of the page.
  const refused = await call('schedule_posts', { items: [{ postId: two, at }] });
  expect(refused.posts[0]).toMatchObject({ status: 'draft' });
  expect(refused.posts[0]?.['refused']).toContain('60 minutes');
  // The next free time is never right now.
  const next = await call('schedule_posts', { items: [{ postId: two }] });
  const time = new Date(next.posts[0]?.['scheduledAt'] ?? '').getTime();
  expect(time).toBeGreaterThanOrEqual(clock.now.getTime() + 15 * 60_000);
  expect(await call('list_posts', { from: clock.now.toISOString() })).toMatchObject({ total: 3 });

  await call('unschedule_posts', { items: [{ postId: one, accountId: lan }] });
  expect(await call('list_posts', { status: 'scheduled' })).toMatchObject({ total: 2 });
  expect(calls).toContain('posts');
});

it('schedules nothing that is too soon or not allowed', async () => {
  const { call, account, clock, allowed } = setup();
  const page = account('Trang');
  const { posts } = await call('create_posts', { posts: [{ text: 'Một', accountIds: [page] }] });
  const postId = posts[0]?.['postId'];
  const in5 = new Date(clock.now.getTime() + 5 * 60_000).toISOString();
  const schedule = (item: object) => call('schedule_posts', { items: [item] });
  await expect(schedule({ postId, at: in5 })).rejects.toThrow('at least 15 minutes');
  await expect(schedule({ postId, at: '2027-02-01' })).rejects.toThrow('date with a time');
  await expect(schedule({ postId, accountId: 'x' })).rejects.toThrow('not for this account');
  allowed.schedule = false;
  await expect(schedule({ postId })).rejects.toThrow('does not let an AI');
  await expect(call('unschedule_posts', { items: [{ postId }] })).rejects.toThrow('does not let');
  expect(await call('list_posts', { status: 'scheduled' })).toMatchObject({ total: 0 });
});

it('creates all posts or none, and names what is wrong', async () => {
  const { call, account } = setup();
  const page = account('Trang');
  const create = (...posts: object[]) => call('create_posts', { posts });
  const good = { text: 'Một', accountIds: [page] };
  await expect(create(good, { text: '', accountIds: [page] })).rejects.toThrow('not valid');
  await expect(create(good, { text: 'Hai', accountIds: ['x'] })).rejects.toThrow('no account');
  await expect(create(good, { text: 'Hai' })).rejects.toThrow('posts[1].accountIds is missing');
  await expect(create({ ...good, hack: 1 })).rejects.toThrow('hack is not known');
  await expect(call('create_posts', { posts: 'x' })).rejects.toThrow('must be a list');
  await expect(call('list_samples', { limit: 1000 })).rejects.toThrow('1 to 100');
  expect(await call('list_posts')).toMatchObject({ total: 0 });
});

it('gets new posts only after the user accepted the risk', async () => {
  const { call, calls, allowed } = setup();
  allowed.risk = false;
  await expect(call('fetch_new_posts')).rejects.toThrow('accept the risk');
  expect(calls).toEqual([]);
  expect(await call('get_fetch_status')).toEqual({ status: 'none' });
  allowed.risk = true;
  expect(await call('fetch_new_posts')).toMatchObject({ status: 'running' });
  expect(calls).toEqual(['browser', 'fetch']);
  expect((await call('get_fetch_status'))['problem']).toContain('Waiting');
});
