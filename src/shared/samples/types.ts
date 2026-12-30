import type { Analysis } from './analysis';

export const SAMPLE_PLATFORMS = ['facebook', 'threads'] as const;
export type SamplePlatform = (typeof SAMPLE_PLATFORMS)[number];

export const METRICS = ['views', 'likes', 'comments', 'shares'] as const;
export type Metric = (typeof METRICS)[number];
/** Null: not known. */
export type MetricValues = Record<Metric, number | null>;

export const SAMPLE_RESULTS = ['win', 'average', 'lose'] as const;
export type SampleResult = (typeof SAMPLE_RESULTS)[number];

export interface SampleImage {
  id: string;
  name: string;
  sha256: string;
}

/** A post of a real person, kept as a reference. */
export interface Sample {
  id: string;
  platform: SamplePlatform;
  text: string;
  /** Page or person that posted it. */
  channel: string;
  link: string;
  /** YYYY-MM-DD */
  publishedOn: string | null;
  note: string;
  favorite: boolean;
  tags: string[];
  images: SampleImage[];
  /** The latest numbers, with the day (YYYY-MM-DD) they were entered. */
  metrics: (MetricValues & { recordedOn: string }) | null;
  /** Set by the user; null: worked out from the numbers. */
  manualResult: SampleResult | null;
  analysis: Analysis;
  /** Number of posts that were written from it. */
  usedCount: number;
  createdAt: string;
}

export interface SampleInput extends Pick<
  Sample,
  | 'platform'
  | 'text'
  | 'channel'
  | 'link'
  | 'publishedOn'
  | 'note'
  | 'tags'
  | 'manualResult'
  | 'analysis'
> {
  /** Null for a new sample. */
  id: string | null;
  imageIds: string[];
  metrics: MetricValues;
  /** Day of the numbers as YYYY-MM-DD; null: today. */
  recordedOn: string | null;
}

/** A post published by the app, before it is saved as a sample. */
export type PublishedPost = Pick<
  Sample,
  'platform' | 'text' | 'channel' | 'link' | 'publishedOn' | 'images'
>;

export type SaveSampleResult =
  | { status: 'saved'; id: string }
  /** The library has this text on this platform already; id is that sample. Nothing was saved. */
  | { status: 'duplicate'; id: string };
