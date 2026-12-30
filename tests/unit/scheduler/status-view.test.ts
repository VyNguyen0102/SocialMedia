import { describe, expect, it } from 'vitest';
import { createStatusView, isPostAddress } from '../../../src/main/scheduler/status-view';
import { CodedError } from '../../../src/main/ipc/result';
import type { PostStatus } from '../../../src/shared/posts/types';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();

function setup() {
  const db = openDb();
  const t = setupPosts(db);
  const state = { paused: false };
  const view = createStatusView({
    ...{ getDb: () => db, targets: t.targets, accounts: t.accounts },
    ...{ isPaused: () => state.paused, now: () => t.clock.now },
  });
  const set = (id: string, column: string, value: string | null) =>
    db.prepare(`UPDATE post_targets SET ${column} = ? WHERE id = ?`).run(value, id);
  const code = (action: () => unknown): string => {
    try {
      action();
    } catch (err) {
      if (err instanceof CodedError) return err.code;
      throw err;
    }
    return 'no error';
  };
  return { ...t, state, view, set, code };
}

describe('status list', () => {
  it('AC-1, AC-2: counts and rows per status', () => {
    const t = setup();
    expect(t.view.list('all', 0)).toMatchObject({ rows: [], counts: { all: 0, failed: 0 } });
    const a = t.account('A');
    const seeds: [PostStatus, number][] = [
      ...([
        ['draft', 2],
        ['scheduled', 3],
        ['publishing', 1],
        ['due', 1],
      ] as [PostStatus, number][]),
      ...([
        ['overdue', 1],
        ['posted', 4],
        ['failed', 2],
        ['skipped', 1],
      ] as [PostStatus, number][]),
    ];
    for (const [status, count] of seeds) {
      for (let i = 0; i < count; i++) t.target(a, status, t.minutes(i));
    }
    expect(t.view.list('all', 0).counts).toEqual({
      ...{ all: 15, draft: 2, scheduled: 4, due: 1, overdue: 1, posted: 4, failed: 2, skipped: 1 },
    });
    expect(t.view.list('all', 0).rows).toHaveLength(15);
    expect(new Set(t.view.list('scheduled', 0).rows.map(({ status }) => status))).toEqual(
      new Set(['scheduled', 'publishing']),
    );
  });

  it('AC-3: order and pages', () => {
    const t = setup();
    const a = t.account('A');
    for (let i = 0; i < 60; i++) t.target(a, 'posted', t.minutes(-i));
    for (const i of [30, 10, 20]) t.target(a, 'scheduled', t.minutes(i));
    const times = (filter: 'posted' | 'scheduled', offset = 0) =>
      t.view.list(filter, offset).rows.map(({ time }) => time);
    expect(times('posted')).toHaveLength(50);
    expect(times('posted')[0]).toBe(t.clock.now.toISOString());
    expect(times('posted', 50)).toHaveLength(10);
    expect(times('scheduled')).toEqual([10, 20, 30].map((i) => t.minutes(i).toISOString()));
  });

  it('gives the calendar everything with a time in the range', () => {
    const t = setup();
    const a = t.account('A');
    const inside = t.target(a, 'posted', t.minutes(5));
    t.target(a, 'scheduled', t.minutes(60));
    t.target(a, 'draft');
    const range = [t.clock.now, t.minutes(60)].map((time) => time.toISOString());
    expect(t.view.between(range[0] ?? '', range[1] ?? '').map(({ id }) => id)).toEqual([inside]);
  });
});

describe('retry', () => {
  it('AC-4, AC-7: now, or never against the limits', () => {
    const t = setup();
    const a = t.account('A');
    const id = t.target(a, 'failed', t.minutes(-60));
    expect(t.view.retry(id, false).changed).toEqual([id]);
    expect(t.targets.get(id)).toMatchObject({
      ...{ status: 'scheduled', scheduledAt: t.clock.now.toISOString() },
    });
    expect(t.code(() => t.view.retry(id, false))).toBe('INVALID_TRANSITION'); // A double click.

    const other = t.target(a, 'failed', t.minutes(-60));
    expect(t.view.retry(other, false).skipped).toMatchObject([
      { reason: { code: 'SPACING' }, suggestedSlot: t.minutes(60).toISOString() },
    ]);
    expect(t.targets.get(other).status).toBe('failed');
  });

  it('AC-5, AC-6, AC-9: refuses and changes nothing', () => {
    const t = setup();
    const a = t.account('A');
    const id = t.target(a, 'failed', t.minutes(-60));
    const before = t.row(id);
    for (const status of ['token_expired', 'logged_out', 'checkpoint'] as const) {
      t.accounts.setStatus(a, status);
      expect(t.code(() => t.view.retry(id, true))).toBe('RECONNECT_REQUIRED');
    }
    t.accounts.setStatus(a, 'ok');
    t.state.paused = true;
    expect(t.code(() => t.view.retry(id, true))).toBe('SCHEDULER_PAUSED');
    t.state.paused = false;
    expect(t.row(id)).toEqual(before);
    t.set(id, 'last_error_code', 'UNKNOWN_RESULT');
    expect(t.code(() => t.view.retry(id, false))).toBe('CONFIRM_REQUIRED');
    expect(t.targets.get(id).status).toBe('failed');
    expect(t.view.retry(id, true).changed).toEqual([id]);
  });
});

it('AC-10, AC-11: attempts, newest first', () => {
  const t = setup();
  const id = t.target(t.account('A'), 'publishing', t.clock.now);
  expect(t.view.log(id)).toEqual([]);
  t.targets.recordResult(id, { ok: false, retryable: true, code: '2', message: 'Later' });
  t.clock.now = t.minutes(1);
  t.targets.transition(id, 'publishing');
  t.targets.recordResult(id, { ok: true, postId: '1', permalink: null });
  expect(t.view.log(id)).toMatchObject([
    { result: 'posted', errorCode: null, attemptedAt: t.clock.now.toISOString() },
    { result: 'failed', errorCode: '2', errorMessage: 'Later' },
  ]);
});

it('AC-12, AC-13: opens only addresses of the platforms', () => {
  for (const good of ['https://www.facebook.com/123/posts/456', 'https://threads.net/x']) {
    expect(isPostAddress(good)).toBe(true);
  }
  for (const bad of [
    ...[null, 'http://www.facebook.com/x', 'javascript:alert(1)', 'https://evil.example.com/x'],
    ...['https://facebook.com.evil.com/x', 'https://notfacebook.com/x', ''],
  ]) {
    expect(isPostAddress(bad)).toBe(false);
  }
  const t = setup();
  const id = t.target(t.account('A'), 'posted', t.clock.now);
  expect(t.code(() => t.view.permalink(id))).toBe('INVALID_PERMALINK');
  t.set(id, 'permalink', 'https://www.facebook.com/123/posts/456');
  expect(t.view.permalink(id)).toBe('https://www.facebook.com/123/posts/456');
});

it('AC-14: bulk reschedule goes in the order of the old times', () => {
  const t = setup();
  const [x, y] = [t.account('X'), t.account('Y')];
  t.accounts.setQueueRules(y, { ...t.accounts.getQueueRules(y), dailyLimit: 1 });
  t.target(y, 'scheduled', new Date(2027, 1, 1, 12));
  const b = t.target(x, 'overdue', t.minutes(-10));
  const a = t.target(x, 'scheduled', t.minutes(-20));
  const c = t.target(y, 'failed', t.minutes(-5));
  const d = t.target(x, 'posted', t.minutes(-500));
  const draft = t.target(x);
  const result = t.targets.reschedule([draft, d, c, b, a], new Date(2027, 1, 1, 9));
  expect(result.changed).toEqual([a]);
  const reasons = Object.fromEntries(result.skipped.map((s) => [s.id, s.reason.code]));
  expect(reasons).toEqual({
    ...{ [b]: 'SPACING', [c]: 'DAILY_LIMIT', [d]: 'WRONG_STATUS', [draft]: 'WRONG_STATUS' },
  });
  expect(t.targets.get(b).status).toBe('overdue');
});

it('AC-18: deletes drafts, never posts', () => {
  const t = setup();
  const a = t.account('A');
  const [draft, waiting] = [t.target(a), t.target(a, 'scheduled', t.minutes(5))];
  const { postId } = t.targets.get(draft);
  expect(t.view.deleteDrafts([draft, waiting])).toMatchObject({
    ...{ changed: [draft], skipped: [{ id: waiting }] },
  });
  expect(t.posts.get(postId).targets).toEqual([]);
  expect(t.targets.get(waiting).status).toBe('scheduled');
});
