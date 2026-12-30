import { describe, expect, it } from 'vitest';
import { useTempDb } from '../helpers/temp-db';
import { setupPosts } from '../helpers/posts';

const { openDb } = useTempDb();
const setup = () => setupPosts(openDb());
const failure = (retryable: boolean) =>
  ({ ok: false, retryable, code: '613', message: 'Too many calls' }) as const;

describe('status changes', () => {
  it('TC-1: refuses changes that are not allowed', () => {
    const t = setup();
    const id = t.target(t.account('A'), 'posted', t.clock.now);
    const before = t.row(id);
    expect(() => t.targets.transition(id, 'scheduled')).toThrow(
      'Invalid transition posted -> scheduled',
    );
    expect(t.row(id)).toEqual(before);
    expect(() => t.targets.transition('unknown', 'scheduled')).toThrow('not found');
  });

  it('unschedules waiting, missed and failed targets', () => {
    const t = setup();
    const a = t.account('A');
    const ids = (['scheduled', 'overdue', 'failed', 'posted'] as const).map((status) =>
      t.target(a, status, t.clock.now),
    );
    const result = t.targets.unschedule(ids);
    expect(new Set(result.changed)).toEqual(new Set(ids.slice(0, 3)));
    expect(result.skipped).toMatchObject([
      { id: ids[3], reason: { code: 'WRONG_STATUS', status: 'posted' } },
    ]);
    expect(t.row(ids[0] ?? '')).toMatchObject({ status: 'draft', scheduled_at: null });
  });
});

describe('scheduling', () => {
  it('follows the rules of each account', () => {
    const t = setup();
    const [a, b] = [t.account('A'), t.account('B')];
    t.accounts.setQueueRules(b, {
      ...{ dailyLimit: 1, spacingMinutes: 0, windowStart: '00:00', windowEnd: '23:59' },
    });
    t.target(b, 'posted', t.minutes(-5));
    const [first, second, other] = [t.target(a), t.target(a), t.target(b)];
    const at = t.minutes(60);
    const result = t.targets.schedule([first, second, other], at);
    expect(result.changed).toHaveLength(1); // The second of A is too close to the first.
    const reasons = Object.fromEntries(result.skipped.map((s) => [s.accountName, s]));
    expect(reasons['A']).toMatchObject({
      reason: { code: 'SPACING' },
      suggestedSlot: t.minutes(120).toISOString(),
    });
    expect(reasons['B']).toMatchObject({
      reason: { code: 'DAILY_LIMIT', rules: { dailyLimit: 1 } },
      suggestedSlot: new Date(2027, 0, 11, 0, 0).toISOString(),
    });
    expect(t.targets.get(result.changed[0] ?? '').scheduledAt).toBe(at.toISOString());
  });

  it('SOC-24 TC-25: refuses videos that an account does not take', () => {
    const t = setup();
    const [a, b] = [t.target(t.account('A')), t.target(t.account('B'))];
    t.video.refused = ['A'];
    for (const result of [
      t.targets.schedule([a, b], t.minutes(60)),
      t.targets.addToQueue([a, b]),
    ]) {
      expect(result).toMatchObject({
        changed: [b],
        skipped: [{ id: a, reason: { code: 'VIDEO' } }],
      });
    }
    // The media of a scheduled post changes.
    t.video.refused = ['B'];
    t.targets.recheck(t.targets.get(b).postId);
    expect(t.row(b)).toMatchObject({
      ...{ status: 'draft', scheduled_at: null },
      last_error: 'Facebook pages allow only one video per post',
    });
    expect(t.video.errors).toHaveLength(1);
  });

  it('atomic: one refused target cancels all', () => {
    const t = setup();
    const a = t.account('A');
    const [one, two] = [t.target(a), t.target(a)];
    const result = t.targets.schedule([one, two], t.minutes(60), { atomic: true });
    expect(result.changed).toEqual([]);
    expect(result.skipped).toHaveLength(1);
    expect(t.targets.listByStatus('scheduled')).toEqual([]);
  });

  it('moves a target without counting its old time, and refuses the past', () => {
    const t = setup();
    const id = t.target(t.account('A'), 'scheduled', t.minutes(60));
    expect(t.targets.schedule([id], t.minutes(90)).changed).toEqual([id]);
    expect(t.targets.schedule([id], t.minutes(-10)).skipped).toMatchObject([
      { reason: { code: 'PAST_TIME' }, suggestedSlot: t.clock.now.toISOString() },
    ]);
  });

  it('TC-4: the queue goes on after the last waiting post', () => {
    const t = setup();
    const a = t.account('A');
    t.target(a, 'scheduled', new Date(2027, 0, 12, 21, 30));
    const [one, two] = [t.target(a), t.target(a)];
    expect(t.targets.addToQueue([one]).changed).toEqual([one]);
    t.targets.addToQueue([two]);
    expect(t.targets.get(one).scheduledAt).toBe(new Date(2027, 0, 13, 8, 0).toISOString());
    expect(t.targets.get(two).scheduledAt).toBe(new Date(2027, 0, 13, 9, 0).toISOString());
  });
});

describe('publishing results', () => {
  it('TC-5: retries after 1, 5 and 15 minutes, then stays failed', () => {
    const t = setup();
    const id = t.target(t.account('A'), 'publishing', t.clock.now);
    for (const minutes of [1, 5, 15]) {
      t.targets.recordResult(id, failure(true));
      expect(t.targets.get(id)).toMatchObject({
        status: 'scheduled',
        scheduledAt: t.minutes(minutes).toISOString(),
      });
      t.targets.transition(id, 'publishing');
    }
    t.targets.recordResult(id, failure(true));
    expect(t.targets.get(id)).toMatchObject({ status: 'failed', attempts: 4 });
    // A new time starts the count again.
    t.targets.schedule([id], t.minutes(30));
    expect(t.row(id)).toMatchObject({ attempts: 0, last_error: null });
  });

  it('TC-6: logs every attempt', () => {
    const t = setup();
    const [a, b] = [t.account('A'), t.account('B')];
    const [good, bad] = [t.target(a, 'publishing'), t.target(b, 'publishing')];
    t.targets.recordResult(good, { ok: true, postId: '1_2', permalink: 'https://x.com' });
    t.targets.recordResult(bad, failure(false));
    const time = t.clock.now.toISOString();
    expect(t.all('SELECT * FROM publish_attempts ORDER BY id')).toMatchObject([
      {
        target_id: good,
        account_name: 'A',
        attempted_at: time,
        result: 'posted',
        error_code: null,
      },
      { target_id: bad, result: 'failed', error_code: '613', error_message: 'Too many calls' },
    ]);
    expect(t.row(good)).toMatchObject({
      status: 'posted',
      posted_at: time,
      permalink: 'https://x.com',
    });
    expect(t.targets.get(bad).status).toBe('failed');
    expect(() => t.targets.recordResult(good, failure(true))).toThrow('Invalid transition');
  });
});
