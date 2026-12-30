import { METRICS, type Sample, type SampleResult } from './types';

export interface ResultRules {
  /** A winner has at least this many times the median. */
  winFactor: number;
  /** Number of latest posts of a page that make its median. */
  recentPosts: number;
  /** With fewer posts to compare, there is no result. */
  minPosts: number;
}

export const DEFAULT_RESULT_RULES: ResultRules = { winFactor: 2.5, recentPosts: 20, minPosts: 5 };
export const RESULT_RULE_LIMITS = {
  winFactor: { min: 1.1, max: 100 },
  recentPosts: { min: 3, max: 200 },
  minPosts: { min: 3, max: 200 },
} as const satisfies Record<keyof ResultRules, { min: number; max: number }>;

export function isResultRules(value: unknown): value is ResultRules {
  if (typeof value !== 'object' || value === null) return false;
  const rules = value as Record<string, unknown>;
  const inRange = (key: keyof ResultRules): boolean => {
    const number = rules[key];
    const { min, max } = RESULT_RULE_LIMITS[key];
    if (typeof number !== 'number' || !(number >= min && number <= max)) return false;
    return key === 'winFactor' || Number.isInteger(number);
  };
  return (
    inRange('winFactor') &&
    inRange('recentPosts') &&
    inRange('minPosts') &&
    (rules['minPosts'] as number) <= (rules['recentPosts'] as number)
  );
}

/** engagement: likes, comments and shares together. */
export type Measure = 'views' | 'engagement';

export type Rating =
  | { result: SampleResult; manual: true }
  | {
      result: SampleResult;
      manual: false;
      measure: Measure;
      /** How many times the median. */
      ratio: number;
      /** What it was compared with, and the number of those posts. */
      scope: 'channel' | 'platform';
      count: number;
    }
  | { result: null; reason: 'noNumbers' | 'tooFewPosts' | 'medianZero' };

export function measureOf(sample: Pick<Sample, 'metrics'>, measure: Measure): number | null {
  const { metrics } = sample;
  if (!metrics) return null;
  if (measure === 'views') return metrics.views;
  const known = METRICS.flatMap((metric) =>
    metric === 'views' || metrics[metric] === null ? [] : [metrics[metric]],
  );
  return known.length === 0 ? null : known.reduce((total, value) => total + value, 0);
}

export function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  const upper = sorted[middle] ?? 0;
  return sorted.length % 2 === 1 ? upper : ((sorted[middle - 1] ?? 0) + upper) / 2;
}

/** Latest first. Posts without a date count as the oldest. */
const byAge = (a: Sample, b: Sample): number =>
  (b.publishedOn ?? '').localeCompare(a.publishedOn ?? '') ||
  b.createdAt.localeCompare(a.createdAt);

/**
 * Result of every sample by its id. A sample is compared with the latest posts of its
 * page or, if the library has too few of them, with all posts of its platform. Views are
 * only ever compared with views, and engagement with engagement.
 */
export function rateSamples(samples: Sample[], rules: ResultRules): Map<string, Rating> {
  const sorted = [...samples].sort(byAge);
  const groups = new Map<string, number[]>();
  const add = (key: string, value: number): void => {
    const group = groups.get(key);
    if (group) group.push(value);
    else groups.set(key, [value]);
  };
  const platformKey = (sample: Sample, measure: Measure): string =>
    JSON.stringify([measure, sample.platform]);
  const channelKey = (sample: Sample, measure: Measure): string =>
    JSON.stringify([measure, sample.platform, sample.channel.normalize('NFC').toLowerCase()]);
  for (const sample of sorted) {
    for (const measure of ['views', 'engagement'] as const) {
      const value = measureOf(sample, measure);
      if (value === null) continue;
      add(platformKey(sample, measure), value);
      if (sample.channel !== '') add(channelKey(sample, measure), value);
    }
  }
  const medians = new Map<string, { median: number; count: number }>();
  const summary = (key: string, limit?: number): { median: number; count: number } => {
    const known = medians.get(key);
    if (known) return known;
    const values = (groups.get(key) ?? []).slice(0, limit);
    const next = { median: median(values), count: values.length };
    medians.set(key, next);
    return next;
  };

  const rate = (sample: Sample, measure: Measure): Rating => {
    const value = measureOf(sample, measure);
    if (value === null) return { result: null, reason: 'noNumbers' };
    const channel = summary(channelKey(sample, measure), rules.recentPosts);
    const scope = channel.count >= rules.recentPosts ? 'channel' : 'platform';
    const base = scope === 'channel' ? channel : summary(platformKey(sample, measure));
    if (base.count < rules.minPosts) return { result: null, reason: 'tooFewPosts' };
    if (base.median === 0) return { result: null, reason: 'medianZero' };
    const ratio = value / base.median;
    const result = ratio >= rules.winFactor ? 'win' : ratio >= 1 ? 'average' : 'lose';
    return { result, manual: false, measure, ratio, scope, count: base.count };
  };

  return new Map(
    samples.map((sample): [string, Rating] => {
      if (sample.manualResult !== null) {
        return [sample.id, { result: sample.manualResult, manual: true }];
      }
      const views = rate(sample, 'views');
      if (views.result !== null) return [sample.id, views];
      const engagement = rate(sample, 'engagement');
      // The reason about the numbers the user has says more than "no numbers".
      const useViews =
        engagement.result === null &&
        engagement.reason === 'noNumbers' &&
        views.reason !== 'noNumbers';
      return [sample.id, useViews ? views : engagement];
    }),
  );
}
