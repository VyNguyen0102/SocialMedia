import { expect, it, vi } from 'vitest';
import { createSites } from '../../../src/main/accounts/sites';
import { loadSelectors } from '../../../src/main/assisted/selectors';
import { createAssistedService } from '../../../src/main/assisted/service';
import type { PostStatus } from '../../../src/shared/posts/types';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();

/** The website answers every question so that the flow reaches the review. */
function setup() {
  const t = setupPosts(openDb());
  const spies = {
    copyText: vi.fn(),
    openFolder: vi.fn(),
    openPage: vi.fn(),
    showPage: vi.fn(),
    remove: vi.fn(() => Promise.resolve()),
  };
  const page = {
    evaluate: (script: string) =>
      Promise.resolve<unknown>(
        script.endsWith('.innerText') ? 'Hello' : script.endsWith('.length') ? 1 : 'clicked',
      ),
    setFiles: () => Promise.resolve(),
  };
  const assisted = createAssistedService({
    ...{ targets: t.targets, accounts: t.accounts, mediaFolder: '/unused' },
    getContent: () => ({ text: 'Hello', link: '', media: [] }),
    openPage: (accountId) => {
      spies.openPage(accountId);
      return { page, getUrl: () => 'https://www.facebook.com/' };
    },
    showPage: spies.showPage,
    sites: createSites({ loginUrl: 'https://www.facebook.com/', cookieDomain: 'facebook.com' }),
    loadSelectors: (platform) => loadSelectors(platform, '/missing'),
    folders: {
      create: () => Promise.resolve('/folder'),
      cleanUp: () => Promise.resolve(),
      remove: spies.remove,
    },
    ...{ copyText: spies.copyText, openFolder: spies.openFolder },
    setAccountStatus: (id, status) => t.accounts.setStatus(id, status),
    onChanged: () => undefined,
  });
  const lan = t.account('Lan', 'personal');
  t.accounts.setStatus(lan, 'ok');
  const review = () => vi.waitFor(() => expect(assisted.list()[0]?.phase).toBe('review'));
  return { ...t, ...spies, assisted, lan, review };
}

it.each(['draft', 'scheduled', 'due', 'overdue'] as const)(
  'TC-11: starts from %s, and cancel goes back to it',
  async (status) => {
    const t = setup();
    const id = t.target(t.lan, status, t.clock.now);
    t.assisted.start(id);
    expect(t.row(id)).toMatchObject({ status: 'publishing', assisted_from_status: status });
    await t.review();
    t.assisted.finish(id, 'cancelled');
    expect(t.row(id)).toMatchObject({ status, assisted_from_status: null });

    t.assisted.start(id);
    t.assisted.tabClosed(t.lan);
    expect(t.row(id)).toMatchObject({ status, assisted_from_status: null });
    expect(t.assisted.list()).toEqual([]);
  },
);

it('a post that waits for the user can be deleted once confirmed', async () => {
  const t = setup();
  const id = t.target(t.lan);
  const postId = String(t.row(id)['post_id']);
  t.assisted.start(id);
  await t.review();
  expect(t.posts.delete(postId, false)).toEqual({
    status: 'needs_confirm',
    counts: { publishing: 1 },
  });
  expect(t.assisted.list()).toHaveLength(1);
  expect(t.posts.delete(postId, true)).toEqual({ status: 'deleted' });
  expect(t.row(id)).toBeUndefined();
});

it.each<PostStatus>(['publishing', 'posted', 'failed', 'skipped'])(
  'TC-11: does not start from %s',
  (status) => {
    const t = setup();
    const id = t.target(t.lan, status, t.clock.now);
    expect(() => t.assisted.start(id)).toThrow('Cannot start');
    expect(t.targets.get(id).status).toBe(status);
  },
);

it('never starts for a page', () => {
  const t = setup();
  const id = t.target(t.account('Shop'));
  expect(() => t.assisted.start(id)).toThrow('Cannot start');
});

it('TC-5: the user confirms or skips', async () => {
  const t = setup();
  const posted = t.target(t.lan, 'due', t.clock.now);
  t.assisted.start(posted);
  await t.review();
  t.assisted.finish(posted, 'posted');
  expect(t.row(posted)).toMatchObject({
    ...{ status: 'posted', posted_manually: 1, assisted_from_status: null },
    posted_at: t.clock.now.toISOString(),
  });
  const skipped = t.target(t.lan, 'due', t.clock.now);
  t.assisted.start(skipped);
  await t.review();
  t.assisted.finish(skipped, 'skipped');
  expect(t.row(skipped)).toMatchObject({ status: 'skipped', posted_manually: 0 });
  expect(t.remove).toHaveBeenCalledTimes(2);
});

it('TC-10: one post per account at a time', async () => {
  const t = setup();
  const first = t.target(t.lan, 'due', t.clock.now);
  const second = t.target(t.lan, 'scheduled', t.minutes(60));
  t.assisted.start(first);
  await t.review();
  t.assisted.start(first);
  expect(t.assisted.list()).toMatchObject([{ targetId: first, busy: false }]);
  t.assisted.start(second);
  expect(t.assisted.list()).toMatchObject([{ targetId: first, busy: true }]);
  expect(t.targets.get(second).status).toBe('scheduled');
  expect(t.openPage).toHaveBeenCalledTimes(1);
  expect(t.showPage).toHaveBeenCalledTimes(3);
});

it.each(['logged_out', 'checkpoint'] as const)('TC-18: a %s account blocks the start', (status) => {
  const t = setup();
  const id = t.target(t.lan, 'scheduled', t.clock.now);
  t.accounts.setStatus(t.lan, status);
  expect(() => t.assisted.start(id)).toThrow(status);
  expect(t.targets.get(id).status).toBe('scheduled');
  expect(t.showPage).not.toHaveBeenCalled();
  expect(t.copyText).not.toHaveBeenCalled();
});
