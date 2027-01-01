import { cleanAddress } from '../browser/bookmarks';
import type { PagePost } from '../browser/page-posts';
import { NO_ANALYSIS } from '../samples/analysis';
import { textKey } from '../samples/text';
import type { SampleInput, SamplePlatform } from '../samples/types';

/** A post as a scan keeps it. */
export type ScannedPost = Omit<PagePost, 'element' | 'sampleId'>;

export interface ScanOptions {
  /** Share of the posts to save, 1 to 100. */
  percent: number;
  /** Null: until the end of the page. */
  max: number | null;
}

export const DEFAULT_PERCENT = 20;
export const SCAN_MAX_LIMIT = 100_000;

/** Why a scan stands still: interrupted means that the app was closed. */
export type ScanReason = 'user' | 'login' | 'moved' | 'error' | 'interrupted';

export interface ScanResult {
  read: number;
  chosen: number;
  added: number;
  /** In the library already; got the new numbers. */
  updated: number;
  /** Deleted from the library before, or the library has the text from someone else. */
  skipped: number;
  /** Chosen, but the whole text could not be read. */
  unsaved: Pick<ScannedPost, 'channel' | 'text'>[];
  withoutNumbers: number;
}

export interface Scan extends ScanOptions {
  id: string;
  /** Null: the account was deleted. */
  accountId: string | null;
  platform: SamplePlatform;
  url: string;
  pageName: string;
  /** stopped: the user decides what happens with the posts that were read. */
  status: 'running' | 'paused' | 'stopped' | 'done';
  reason: ScanReason | null;
  /** The page is not on the screen, so it loads nothing. Goes on by itself. */
  waiting: boolean;
  read: number;
  withoutNumbers: number;
  /** Posts that would be saved if the scan ended now. */
  wouldSave: number;
  result: ScanResult | null;
}

export type ScanAction = 'pause' | 'resume' | 'stop' | 'save' | 'discard' | 'close';

export const isScanOptions = ({ percent, max }: ScanOptions): boolean =>
  Number.isInteger(percent) &&
  percent >= 1 &&
  percent <= 100 &&
  (max === null || (Number.isInteger(max) && max >= 1 && max <= SCAN_MAX_LIMIT));

const ENDLESS: Record<SamplePlatform, RegExp> = {
  facebook:
    /^\/?$|^\/groups(\/(feed|discover|joins))?\/?$|^\/(home\.php|watch|reel|marketplace|messages|notifications|friends|gaming|login|checkpoint)(\/|$)/,
  threads: /^\/?$|^\/(for_you|following|activity|login)(\/|$)/,
};

/** False for feeds without an end and for pages without posts. */
export function isScannable(platform: SamplePlatform, url: string): boolean {
  if (!URL.canParse(url)) return false;
  return !ENDLESS[platform].test(new URL(url).pathname);
}

const ORDER = 'sorting_setting';

/** The address that shows the posts of a group with the newest first. Others stay as they are. */
export function scanUrl(platform: SamplePlatform, url: string): string {
  const result = new URL(cleanAddress(url));
  if (platform === 'facebook' && /^\/groups\/[^/]+\/?$/.test(result.pathname)) {
    result.searchParams.set(ORDER, 'CHRONOLOGICAL');
  }
  return result.href;
}

/** The same for all addresses of one page. */
export function sourceUrl(url: string): string {
  const result = new URL(cleanAddress(url));
  result.hostname = result.hostname.replace(/^(web|m|mbasic)\.(?=facebook\.)/, 'www.');
  result.searchParams.delete(ORDER);
  result.searchParams.delete('_rdc');
  result.searchParams.delete('_rdr');
  result.searchParams.sort();
  result.pathname = result.pathname.replace(/(.)\/+$/, '$1');
  return result.href;
}

export const hasNumbers = ({ metrics }: ScannedPost): boolean =>
  metrics.likes !== null || metrics.comments !== null;

const score = ({ metrics }: ScannedPost): number => (metrics.likes ?? 0) + (metrics.comments ?? 0);

/** Negative if a is the better post. */
const compare = (a: ScannedPost, b: ScannedPost): number =>
  score(b) - score(a) || (b.metrics.comments ?? 0) - (a.metrics.comments ?? 0);

export const shareOf = (count: number, percent: number): number =>
  Math.ceil((count * percent) / 100);

/** The best of posts with the same text, and how many different texts there are. */
export function chooseTop<T extends ScannedPost>(
  posts: T[],
  percent: number,
): { read: number; chosen: T[] } {
  const best = new Map<string, T>();
  for (const post of posts) {
    const key = textKey(post.text);
    const other = best.get(key);
    if (!other || compare(post, other) < 0) best.set(key, post);
  }
  const ranked = [...best.values()].filter(hasNumbers).sort(compare);
  return { read: best.size, chosen: ranked.slice(0, shareOf(best.size, percent)) };
}

/** Posts without repeats: same link, or same author and text. */
export function createPostList<T extends ScannedPost>(initial: T[] = []) {
  const posts: T[] = [];
  const byLink = new Map<string, T>();
  const byText = new Map<string, T>();
  const cutOff = new Map<string, Set<T>>();
  const keyOf = ({ channel, text }: ScannedPost): string => `${channel}\n${textKey(text)}`;

  const index = (post: T): void => {
    if (post.link !== '') byLink.set(post.link, post);
    byText.set(keyOf(post), post);
    const open = cutOff.get(post.channel) ?? new Set<T>();
    if (post.truncated) cutOff.set(post.channel, open.add(post));
    else open.delete(post);
  };

  /** The post in the list that is the same one. */
  const find = (post: ScannedPost): T | undefined => {
    const exact = (post.link !== '' ? byLink.get(post.link) : undefined) ?? byText.get(keyOf(post));
    if (exact) return exact;
    const text = textKey(post.text);
    // A post whose text was cut off is the same as the one with the whole text.
    if (!post.truncated) {
      return [...(cutOff.get(post.channel) ?? [])].find((other) =>
        text.startsWith(textKey(other.text)),
      );
    }
    return posts.find(
      (other) => other.channel === post.channel && textKey(other.text).startsWith(text),
    );
  };

  /** Adds the post, or brings the one in the list up to date. Returns it if anything changed. */
  const add = (post: ScannedPost, create: (post: ScannedPost) => T): T | null => {
    const old = find(post);
    if (!old) {
      const added = create(post);
      posts.push(added);
      index(added);
      return added;
    }
    const before = JSON.stringify(old);
    // A page shows only the start of a text again after the whole one was open.
    if (old.truncated || !post.truncated) {
      old.text = post.text;
      old.truncated = post.truncated;
    }
    if (old.link === '') old.link = post.link;
    old.publishedOn ??= post.publishedOn;
    // Numbers can appear a little later than the post.
    if (hasNumbers(post)) old.metrics = post.metrics;
    index(old);
    return JSON.stringify(old) === before ? null : old;
  };

  for (const post of initial) {
    posts.push(post);
    index(post);
  }
  return { posts, find, add };
}

export const toSampleInput = (post: ScannedPost): SampleInput => ({
  ...{ id: null, platform: post.platform, text: post.text, channel: post.channel },
  ...{ link: post.link, publishedOn: post.publishedOn, note: '', tags: [], imageIds: [] },
  ...{ manualResult: null, analysis: NO_ANALYSIS, metrics: post.metrics, recordedOn: null },
});
