import { describe, expect, it, vi } from 'vitest';
import { createScheduler } from '../../../src/main/scheduler/runtime';
import type { PublishResult } from '../../../src/shared/scheduler/types';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();

function setup(result: () => Promise<PublishResult> = () => Promise.resolve(success)) {
  const t = setupPosts(openDb());
  const publish = vi.fn(result);
  const onDue = vi.fn();
  const onFailed = vi.fn();
  const logError = vi.fn();
  const state = { paused: false };
  const scheduler = createScheduler({
    ...{ targets: t.targets, accounts: t.accounts, publish, onDue, onFailed, logError },
    onChanged: () => undefined,
    isPaused: () => state.paused,
    now: () => t.clock.now,
  });
  return { ...t, scheduler, publish, onDue, onFailed, logError, state };
}
const success: PublishResult = { ok: true, postId: '1', permalink: null };

describe('scheduler', () => {
  it('publishes a due page post exactly once', async () => {
    const t = setup();
    const page = t.account('Page');
    const id = t.target(page, 'scheduled', t.clock.now);
    const later = t.target(page, 'scheduled', t.minutes(1));
    t.scheduler.tick();
    t.scheduler.tick();
    expect(t.targets.get(id).status).toBe('publishing');
    await t.scheduler.idle();
    expect(t.publish).toHaveBeenCalledTimes(1);
    expect(t.targets.get(id).status).toBe('posted');
    expect(t.targets.get(later).status).toBe('scheduled');
  });

  it('never publishes to a personal profile', () => {
    const t = setup();
    const id = t.target(t.account('Me', 'personal'), 'scheduled', t.clock.now);
    t.scheduler.tick();
    t.scheduler.tick();
    expect(t.targets.get(id).status).toBe('due');
    expect(t.onDue).toHaveBeenCalledTimes(1);
    expect(t.publish).not.toHaveBeenCalled();
  });

  it('makes posts overdue when they are more than 5 minutes late', async () => {
    const t = setup();
    const late = t.target(t.account('A'), 'scheduled', t.minutes(-6));
    const nearly = t.target(t.account('B'), 'scheduled', t.minutes(-4));
    t.scheduler.tick();
    await t.scheduler.idle();
    expect(t.targets.get(late).status).toBe('overdue');
    expect(t.targets.get(nearly).status).toBe('posted');

    t.scheduler.postNow(late);
    t.scheduler.postNow(late);
    await t.scheduler.idle();
    expect(t.targets.get(late).status).toBe('posted');
    expect(t.publish).toHaveBeenCalledTimes(2);
  });

  it('does nothing while paused, and waits for a page without a valid token', () => {
    const t = setup();
    const page = t.account('Page');
    const id = t.target(page, 'scheduled', t.clock.now);
    t.state.paused = true;
    t.scheduler.tick();
    expect(t.targets.get(id).status).toBe('scheduled');
    t.state.paused = false;
    t.accounts.setStatus(page, 'token_expired');
    t.scheduler.tick();
    expect(t.targets.get(id).status).toBe('scheduled');
    expect(t.publish).not.toHaveBeenCalled();
  });

  it('reports only failures that are final', async () => {
    const error = { ok: false, code: '2', message: 'Try later' } as const;
    const answers: PublishResult[] = [
      { ...error, retryable: true },
      { ...error, retryable: false },
    ];
    const t = setup(() => Promise.resolve(answers.shift() ?? success));
    const id = t.target(t.account('Page'), 'scheduled', t.clock.now);
    t.scheduler.tick();
    await t.scheduler.idle();
    expect(t.onFailed).not.toHaveBeenCalled();
    t.clock.now = t.minutes(1);
    t.scheduler.tick();
    await t.scheduler.idle();
    expect(t.onFailed).toHaveBeenCalledTimes(1);
    expect(t.targets.get(id).status).toBe('failed');
  });

  it('does not repeat a post with an unknown result', async () => {
    const t = setup(() => Promise.reject(new Error('bug')));
    const a = t.account('A');
    const id = t.target(a, 'scheduled', t.clock.now);
    const crashed = t.target(a, 'publishing', t.minutes(-60));
    t.scheduler.start();
    t.scheduler.stop();
    await t.scheduler.idle();
    for (const target of [id, crashed]) {
      expect(t.row(target)).toMatchObject({
        status: 'failed',
        last_error_code: 'UNKNOWN_RESULT',
        last_error: 'Unknown result, check the page',
      });
    }
    expect(t.publish).toHaveBeenCalledTimes(1);
  });

  it('SOC-31: snoozes a reminder', () => {
    const t = setup();
    const id = t.target(t.account('Me', 'personal'), 'scheduled', t.clock.now);
    t.scheduler.tick();
    t.scheduler.snooze(id, 15);
    const start = t.clock.now.getTime();
    t.clock.now = new Date(start + 14 * 60_000);
    t.scheduler.tick();
    expect(t.onDue).toHaveBeenCalledTimes(1);
    t.clock.now = new Date(start + 15 * 60_000);
    t.scheduler.tick();
    t.scheduler.tick();
    expect(t.onDue).toHaveBeenCalledTimes(2);
  });

  it('SOC-31: a due post becomes overdue after 24 hours, snoozed or not', () => {
    const t = setup();
    const id = t.target(t.account('Me', 'personal'), 'due', t.clock.now);
    const start = t.clock.now.getTime();
    t.clock.now = new Date(start + 24 * 60 * 60_000 - 1000);
    t.scheduler.tick();
    t.scheduler.snooze(id, 60);
    expect(t.targets.get(id).status).toBe('due');
    t.clock.now = new Date(start + 24 * 60 * 60_000);
    t.scheduler.tick();
    expect(t.targets.get(id).status).toBe('overdue');
    expect(t.onDue).not.toHaveBeenCalled();
  });

  it('SOC-15: a post by hand goes back to its status after a restart', () => {
    const t = setup();
    const id = t.target(t.account('Me', 'personal'), 'due', t.clock.now);
    t.targets.startAssisted(id);
    t.scheduler.start();
    t.scheduler.stop();
    expect(t.row(id)).toMatchObject({ status: 'due', assisted_from_status: null });
  });

  it('postNow on an overdue personal target stays due on the next tick', () => {
    const t = setup();
    const id = t.target(t.account('Me', 'personal'), 'overdue', t.minutes(-25 * 60));
    t.scheduler.postNow(id);
    expect(t.targets.get(id).status).toBe('due');
    t.scheduler.tick();
    expect(t.targets.get(id).status).toBe('due');
  });
});
