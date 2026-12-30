import { describe, expect, it } from 'vitest';
import { NO_ANALYSIS } from '../../../src/shared/samples/analysis';
import {
  cleanTags,
  localDay,
  matchesSample,
  parseMetric,
  sampleProblems,
  type SampleFilter,
} from '../../../src/shared/samples/rules';
import type { Sample, SampleInput } from '../../../src/shared/samples/types';

const metrics = { views: null, likes: null, comments: null, shares: null };
const input: SampleInput = {
  ...{ id: null, platform: 'facebook', text: 'Hello', channel: '', link: '', publishedOn: null },
  ...{ note: '', tags: [], imageIds: [], metrics, recordedOn: null, manualResult: null },
  ...{ analysis: NO_ANALYSIS },
};
const sample: Sample = {
  ...{ id: '1', platform: 'threads', text: 'Đừng mua kem chống nắng', channel: 'Shop Mẹ' },
  ...{ link: '', publishedOn: null, note: 'hook hay', favorite: false, tags: ['Trend Tết'] },
  ...{ images: [], metrics: null, manualResult: null, createdAt: '' },
  usedCount: 0,
  analysis: { labels: { hook_type: 'hot_take' }, quotes: {}, skeleton: '' },
};

describe('sampleProblems', () => {
  it.each<[string, Partial<SampleInput>, string[]]>([
    ['only a text', {}, []],
    ['a blank text', { text: ' \n' }, ['emptyText']],
    ['a text over the limit', { text: 'a'.repeat(63_207) }, ['textTooLong']],
    ['a link of another kind', { link: 'javascript:alert(1)' }, ['badLink']],
    ['today', { publishedOn: '2026-12-30' }, []],
    ['tomorrow', { publishedOn: '2026-12-31' }, ['futureDate']],
    ['a day that does not exist', { publishedOn: '2026-02-30' }, ['badDate']],
    ['zero', { metrics: { ...metrics, likes: 0 } }, []],
    ['a negative number', { metrics: { ...metrics, likes: -1 } }, ['badMetric']],
    ['no number', { metrics: { ...metrics, views: NaN } }, ['badMetric']],
    ['a long tag', { tags: ['a'.repeat(31)] }, ['badTags']],
    ['a long note', { note: 'a'.repeat(2001) }, ['tooLong']],
    ['another platform', { platform: 'tiktok' as 'threads' }, ['badPlatform']],
    ['numbers from tomorrow', { recordedOn: '2026-12-31' }, ['futureDate']],
  ])('%s', (_label, change, expected) => {
    expect(sampleProblems({ ...input, ...change }, '2026-12-30')).toEqual(expected);
  });
});

it.each([
  ['', null],
  ['12000', 12_000],
  ['12.000', 12_000],
  ['1,234,567', 1_234_567],
  ['12 000', 12_000],
  ['1.5', NaN],
  ['1.234,567', NaN],
  ['12K', NaN],
  ['-3', NaN],
])('parseMetric reads %j', (text, expected) => {
  expect(parseMetric(text)).toBe(expected);
});

it('cleanTags drops empty and repeated tags', () => {
  expect(cleanTags([' Trend  Tết ', '', 'trend tết', 'Sale'])).toEqual(['Trend Tết', 'Sale']);
});

it('localDay is the day on this computer', () => {
  expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
});

describe('matchesSample', () => {
  const all: SampleFilter = {
    ...{
      query: '',
      platform: 'all',
      channel: '',
      tag: '',
      favoriteOnly: false,
      result: 'all',
      label: '',
    },
  };
  it.each<[Partial<SampleFilter>, boolean]>([
    [{}, true],
    [{ query: 'chong  dung' }, true],
    [{ query: 'tet shop hook' }, true],
    [{ query: 'chong gió' }, false],
    [{ platform: 'facebook' }, false],
    [{ channel: 'shop mẹ' }, true],
    [{ tag: 'Sale' }, false],
    [{ favoriteOnly: true }, false],
    [{ result: 'win' }, true],
    [{ result: 'unknown' }, false],
    [{ label: 'none' }, false],
    [{ label: 'hook_type:hot_take' }, true],
    [{ label: 'hook_type:open_question' }, false],
  ])('%j -> %s', (change, expected) => {
    expect(matchesSample(sample, { ...all, ...change }, 'win')).toBe(expected);
  });
});
