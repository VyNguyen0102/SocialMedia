import { describe, expect, it } from 'vitest';
import { createPublishedPostReader } from '../../../src/main/samples/from-post';
import { NO_ANALYSIS } from '../../../src/shared/samples/analysis';
import { winningPatterns } from '../../../src/shared/samples/patterns';
import type { Rating } from '../../../src/shared/samples/result';
import type { Sample, SampleResult } from '../../../src/shared/samples/types';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

describe('winningPatterns', () => {
  const stats = (rows: [SampleResult | null, Record<string, string>][]) => {
    const samples = rows.map(
      ([, labels], id) => ({ id: String(id), analysis: { ...NO_ANALYSIS, labels } }) as Sample,
    );
    const ratings = new Map(
      rows.map(([result], id): [string, Rating] => [
        String(id),
        result === null ? { result, reason: 'noNumbers' } : { result, manual: true },
      ]),
    );
    return winningPatterns(samples, ratings);
  };
  const times = <T>(count: number, value: T): T[] => Array.from({ length: count }, () => value);
  const hot = { hook_type: 'hot_take' };
  const story = { hook_type: 'story' };

  it('counts labels alone and together, only for posts with a result', () => {
    const both = { ...hot, funnel_stage: 'TOFU' };
    const { patterns, total } = stats([
      ...times(3, ['win', both] as [SampleResult, typeof both]),
      ...times(3, ['lose', hot] as [SampleResult, typeof hot]),
      ...times(5, [null, both] as [null, typeof both]),
      ['win', {}],
    ]);
    expect(total).toEqual({ wins: 3, count: 6 });
    expect(patterns).toEqual([
      { labels: { funnel_stage: 'TOFU' }, wins: 3, count: 3 },
      { labels: both, wins: 3, count: 3 },
      { labels: hot, wins: 3, count: 6 },
    ]);
  });

  it('leaves out small groups and those without winners, and trusts more posts more', () => {
    const { patterns } = stats([
      ...times(3, ['win', hot] as [SampleResult, typeof hot]),
      ...times(19, ['win', story] as [SampleResult, typeof story]),
      ['lose', story],
      ...times(2, ['win', { hook_type: 'question' }] as [SampleResult, Record<string, string>]),
      ...times(9, ['lose', { hook_type: 'stat' }] as [SampleResult, Record<string, string>]),
    ]);
    expect(patterns.map(({ labels }) => labels)).toEqual([story, hot]);
  });
});

describe('a published post as a sample', () => {
  const { openDb } = useTempDb();
  const setup = () => {
    const db = openDb();
    const t = setupPosts(db);
    const read = createPublishedPostReader({ getDb: () => db, posts: t.posts, media: t.media });
    const set = (id: string, column: string, value: string) =>
      db.prepare(`UPDATE post_targets SET ${column} = ? WHERE id = ?`).run(value, id);
    return { ...t, db, read, set };
  };

  it('has the text of that account, its page, day and address', () => {
    const t = setup();
    const account = t.account('Shop');
    const id = t.target(account, 'posted', new Date(2027, 0, 9, 23, 30));
    t.set(id, 'permalink', 'https://www.facebook.com/1/posts/2');
    expect(t.read(id)).toEqual({
      ...{ platform: 'facebook', text: 'Hello', channel: 'Shop', publishedOn: '2027-01-09' },
      ...{ link: 'https://www.facebook.com/1/posts/2', images: [] },
    });
    t.db
      .prepare('INSERT INTO post_variations VALUES (?, ?, ?, NULL, ?)')
      .run(t.row(id)['post_id'], account, 'Own text', '');
    t.set(id, 'permalink', 'https://evil.example.com/');
    expect(t.read(id)).toMatchObject({ text: 'Own text', link: '' });
  });

  it('refuses posts that are not published, or not on Facebook or Threads', () => {
    const t = setup();
    const account = t.account('Shop');
    expect(() => t.read(t.target(account, 'draft'))).toThrow();
    const id = t.target(account, 'posted', t.clock.now);
    t.set(id, 'account_platform', 'instagram');
    expect(() => t.read(id)).toThrow();
    expect(() => t.read('gone')).toThrow();
  });
});
