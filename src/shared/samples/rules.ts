import { normalizeName } from '../media/names';
import { TEXT_MAX } from '../platforms/limits';
import { countCharacters, isWebLink } from '../posts/rules';
import { analysisProblems, isAnalyzed, type AnalysisProblem } from './analysis';
import {
  METRICS,
  SAMPLE_PLATFORMS,
  SAMPLE_RESULTS,
  type Sample,
  type SampleInput,
  type SampleResult,
} from './types';

export const SAMPLE_LIMITS = { channel: 200, note: 2000, tag: 30, tags: 20, images: 20 };
const METRIC_MAX = 1_000_000_000_000;

export type SampleProblem =
  | 'badPlatform'
  | 'emptyText'
  | 'textTooLong'
  | 'badLink'
  | 'badDate'
  | 'futureDate'
  | 'badMetric'
  | 'badTags'
  | 'tooLong'
  | AnalysisProblem;

/** Local day as YYYY-MM-DD. */
export function localDay(time: Date): string {
  const two = (value: number): string => String(value).padStart(2, '0');
  return `${String(time.getFullYear())}-${two(time.getMonth() + 1)}-${two(time.getDate())}`;
}

function isDay(day: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return false;
  const time = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(time.getTime()) && time.toISOString().startsWith(day);
}

/**
 * A typed number, with or without separators: 12000, 12.000 and 12,000 are the same.
 * Null if empty, NaN if it is not a whole number.
 */
export function parseMetric(text: string): number | null {
  const value = text.trim();
  if (value === '') return null;
  if (/^\d+$/.test(value)) return Number(value);
  return /^\d{1,3}([.,\s])\d{3}(\1\d{3})*$/.test(value) ? Number(value.replace(/\D/g, '')) : NaN;
}

export function isMetric(value: number | null): boolean {
  return value === null || (Number.isInteger(value) && value >= 0 && value <= METRIC_MAX);
}

/** today: YYYY-MM-DD. Null is a day that is not known. */
export function dayProblem(day: string | null, today: string): 'badDate' | 'futureDate' | null {
  if (day === null) return null;
  if (!isDay(day)) return 'badDate';
  return day > today ? 'futureDate' : null;
}

/** today: YYYY-MM-DD */
export function sampleProblems(input: SampleInput, today: string): SampleProblem[] {
  const problems: SampleProblem[] = [];
  if (input.text.trim() === '') problems.push('emptyText');
  // A sample may be longer than what its platform accepts from this app.
  if (countCharacters(input.text) > TEXT_MAX.facebook) problems.push('textTooLong');
  if (input.link.trim() !== '' && !isWebLink(input.link.trim())) problems.push('badLink');
  if (!SAMPLE_PLATFORMS.includes(input.platform)) problems.push('badPlatform');
  const days = [input.publishedOn, input.recordedOn].map((day) => dayProblem(day, today));
  for (const problem of ['badDate', 'futureDate'] as const) {
    if (days.includes(problem)) problems.push(problem);
  }
  if (!METRICS.every((metric) => isMetric(input.metrics[metric]))) problems.push('badMetric');
  if (
    input.tags.length > SAMPLE_LIMITS.tags ||
    input.tags.some((tag) => countCharacters(tag) > SAMPLE_LIMITS.tag)
  ) {
    problems.push('badTags');
  }
  if (
    countCharacters(input.channel) > SAMPLE_LIMITS.channel ||
    countCharacters(input.note) > SAMPLE_LIMITS.note ||
    input.imageIds.length > SAMPLE_LIMITS.images ||
    (input.manualResult !== null && !SAMPLE_RESULTS.includes(input.manualResult))
  ) {
    problems.push('tooLong');
  }
  problems.push(...analysisProblems(input.analysis, input.text));
  return problems;
}

/** Without empty tags and tags that only differ in upper case. */
export function cleanTags(tags: string[]): string[] {
  const seen = new Set<string>();
  return tags
    .map((tag) => tag.normalize('NFC').trim().replace(/\s+/g, ' '))
    .filter((tag) => {
      const key = tag.toLowerCase();
      if (tag === '' || seen.has(key)) return false;
      seen.add(key);
      return true;
    });
}

export interface SampleFilter {
  query: string;
  platform: Sample['platform'] | 'all';
  /** Empty: all. */
  channel: string;
  tag: string;
  favoriteOnly: boolean;
  /** unknown: no result yet. */
  result: SampleResult | 'unknown' | 'all';
  /** Empty: all; none: not analyzed yet; otherwise a label and its value as name:value. */
  label: string;
}

export const NO_SAMPLE_FILTER: SampleFilter = {
  ...{ query: '', platform: 'all', channel: '', tag: '', favoriteOnly: false },
  ...{ result: 'all', label: '' },
};

/** Every word of the query has to be in the sample; accents do not matter. */
export function matchesSample(
  sample: Sample,
  filter: SampleFilter,
  result: SampleResult | null,
): boolean {
  const { text, channel, note, tags } = sample;
  const content = normalizeName([text, channel, note, ...tags].join('\n'));
  const { labels } = sample.analysis;
  const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
  return (
    (filter.platform === 'all' || sample.platform === filter.platform) &&
    (filter.channel === '' || same(channel, filter.channel)) &&
    (filter.tag === '' || tags.some((tag) => same(tag, filter.tag))) &&
    (!filter.favoriteOnly || sample.favorite) &&
    (filter.result === 'all' || (result ?? 'unknown') === filter.result) &&
    (filter.label === '' ||
      (filter.label === 'none'
        ? !isAnalyzed(sample.analysis)
        : Object.entries(labels).some((entry) => entry.join(':') === filter.label))) &&
    normalizeName(filter.query)
      .split(/\s+/)
      .every((word) => content.includes(word))
  );
}

/** Different values in alphabetical order, ignoring upper case. */
export function distinct(values: string[]): string[] {
  return cleanTags(values).sort((a, b) => a.localeCompare(b));
}
