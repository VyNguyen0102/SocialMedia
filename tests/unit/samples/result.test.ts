import { describe, expect, it } from 'vitest';
import { NO_ANALYSIS } from '../../../src/shared/samples/analysis';
import {
  DEFAULT_RESULT_RULES,
  isResultRules,
  median,
  rateSamples,
} from '../../../src/shared/samples/result';
import type { MetricValues, Sample } from '../../../src/shared/samples/types';

const none = { views: null, likes: null, comments: null, shares: null };
let next = 0;
const sample = (values: Partial<MetricValues> | null, change: Partial<Sample> = {}): Sample => ({
  ...{ id: String(next++), platform: 'facebook', text: '', channel: 'Shop', link: '', note: '' },
  ...{ publishedOn: '2026-06-01', favorite: false, tags: [], images: [], createdAt: '' },
  ...{ manualResult: null, analysis: NO_ANALYSIS, usedCount: 0 },
  ...{ metrics: values && { ...none, ...values, recordedOn: '2026-12-01' } },
  ...change,
});
const many = (count: number, values: Partial<MetricValues>, change: Partial<Sample> = {}) =>
  Array.from({ length: count }, () => sample(values, change));
const rate = (samples: Sample[], rules = DEFAULT_RESULT_RULES) => {
  const [first] = samples;
  return rateSamples(samples, rules).get(first?.id ?? '');
};

it('median', () => {
  expect(median([5, 1, 3])).toBe(3);
  expect(median([4, 1, 3, 2])).toBe(2.5);
});

describe('rateSamples', () => {
  it.each([
    [250, 'win', 2.5],
    [249, 'average', 2.49],
    [100, 'average', 1],
    [99, 'lose', 0.99],
    [0, 'lose', 0],
  ])('%d views against a median of 100: %s', (views, result, ratio) => {
    expect(rate([sample({ views }), ...many(20, { views: 100 })])).toEqual({
      ...{ result, manual: false, measure: 'views', ratio, scope: 'channel', count: 20 },
    });
  });

  it('uses only the latest 20 posts of the page', () => {
    const latest = many(20, { views: 100 });
    const old = many(30, { views: 9000 }, { publishedOn: '2025-01-01' });
    const undated = many(5, { views: 9000 }, { publishedOn: null });
    expect(rate([...latest, ...undated, ...old])).toMatchObject({ result: 'average', ratio: 1 });
    expect(rate([...old, ...undated, ...latest])).toMatchObject({ result: 'win', ratio: 90 });
  });

  it('compares a page with fewer than 20 posts with its whole platform', () => {
    const own = many(19, { views: 10 });
    const others = many(30, { views: 100 }, { channel: 'Other' });
    const threads = many(90, { views: 1 }, { platform: 'threads' });
    expect(rate([...own, ...others, ...threads])).toMatchObject({
      ...{ result: 'lose', scope: 'platform', count: 49, ratio: 0.1 },
    });
    // The name of a page may be typed in another case.
    const twenty = [...own, sample({ views: 10 }, { channel: 'SHOP' })];
    expect(rate([...twenty, ...others])).toMatchObject({ scope: 'channel', result: 'average' });
  });

  it('never compares views with engagement', () => {
    const likes = many(6, { likes: 10, shares: 0 });
    expect(rate([sample({ views: 9999, likes: 5 }), ...likes])).toMatchObject({
      ...{ result: 'lose', measure: 'engagement', ratio: 0.5, count: 7 },
    });
    expect(rate([sample({ views: 9999 }), ...likes])).toEqual({
      ...{ result: null, reason: 'tooFewPosts' },
    });
    expect(rate([sample({ likes: 10, comments: 10, shares: 10 }), ...likes])).toMatchObject({
      ...{ result: 'win', ratio: 3 },
    });
  });

  it('gives no result without enough data', () => {
    expect(rate([sample(null), ...many(20, { views: 5 })])).toMatchObject({ reason: 'noNumbers' });
    expect(rate(many(4, { views: 5 }))).toMatchObject({ reason: 'tooFewPosts' });
    expect(rate(many(5, { views: 5 }))).toMatchObject({ result: 'average' });
    expect(rate(many(5, { views: 0 }))).toMatchObject({ reason: 'medianZero' });
  });

  it('follows the user and the rules', () => {
    const posts = many(20, { views: 100 });
    expect(rate([sample(null, { manualResult: 'win' }), ...posts])).toEqual({
      ...{ result: 'win', manual: true },
    });
    const rules = { winFactor: 1.5, recentPosts: 10, minPosts: 3 };
    expect(rate([sample({ views: 150 }), ...posts], rules)).toMatchObject({
      ...{ result: 'win', count: 10 },
    });
  });
});

it('isResultRules', () => {
  expect(isResultRules(DEFAULT_RESULT_RULES)).toBe(true);
  for (const change of [
    { winFactor: 1 },
    { winFactor: NaN },
    { recentPosts: 20.5 },
    { minPosts: 21 },
    { minPosts: '5' },
  ]) {
    expect(isResultRules({ ...DEFAULT_RESULT_RULES, ...change })).toBe(false);
  }
  expect(isResultRules(null)).toBe(false);
});
