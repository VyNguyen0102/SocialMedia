import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { sourceUrl, type createPostList } from '../../shared/collect/scan';
import type { SamplePlatform } from '../../shared/samples/types';
import type { Page } from '../assisted/page';
import { readPagePosts, showWholePost } from '../browser/page-posts';
import type { StoredPost } from './repository';

/** The open page of an account, if it belongs to the account's website. */
export interface ScanPage {
  platform: SamplePlatform;
  page: Pick<Page, 'evaluate'>;
  url: string;
  title: string;
  isOwnLink: (url: string) => boolean;
  /** The website wants a login or a check. */
  blocked: boolean;
  /** The user can see it. */
  shown: boolean;
}

export interface ReaderDeps {
  pageOf: (accountId: string) => ScanPage | null;
  logError: (message: string) => void;
  /** Between two steps; waiting for more at the end of the page takes longer. */
  pauseMs?: number;
}

export type PostList = ReturnType<typeof createPostList<StoredPost>>;

export interface ReadInput {
  accountId: string;
  url: string;
  /** Gets the posts. */
  list: PostList;
  max: number | null;
  /** The caller no longer wants the page to be read. */
  isEnded: () => boolean;
  /** Stands still without ending. */
  isHeld?: () => boolean;
  /** Nothing further down is needed. */
  isEnough?: () => boolean;
  /** Posts that are new or changed. */
  onPosts: (posts: StoredPost[]) => void;
  /** After every step. */
  onStep: () => void;
  /** The page is not on the screen. */
  onWaiting: (waiting: boolean) => void;
}

/** end: everything was read, or as much as was asked for. */
export type ReadOutcome = 'end' | 'login' | 'moved' | 'error' | 'ended';

/** Times to wait at the end of the page before it counts as the end. */
const END_TRIES = 6;
/** Before the first post, the page may still be loading. */
const FIRST_TRIES = 12;
const ERROR_TRIES = 5;
const EXPAND_TRIES = 2;
/** A page that is left while it is read may never answer. */
const ANSWER_MS = 15_000;
/** Facebook can keep loading for minutes. */
export const OPEN_MS = 15_000;
export const PAUSE_MS = 1500;

const SCROLL = `(() => {
  const root = document.scrollingElement;
  const atEnd = root.scrollTop + innerHeight >= root.scrollHeight - 50;
  if (!document.hidden) scrollBy(0, innerHeight * 0.8);
  return { atEnd, height: root.scrollHeight, hidden: document.hidden };
})()`;

/** Rejects if the page does not answer in time. */
export async function answer<T>(promise: Promise<T>): Promise<T> {
  const timer = new AbortController();
  try {
    return await Promise.race([
      promise,
      delay(ANSWER_MS, undefined, { signal: timer.signal }).then(() => {
        throw new Error('The page does not answer');
      }),
    ]);
  } finally {
    timer.abort();
  }
}

/** Reads the posts of the open page and scrolls on, until its end. */
export async function readToEnd(deps: ReaderDeps, input: ReadInput): Promise<ReadOutcome> {
  const { accountId, url, list, max, isEnded, onPosts, onStep, onWaiting } = input;
  const { isHeld = () => false, isEnough = () => false } = input;
  const pauseMs = deps.pauseMs ?? PAUSE_MS;
  const expandTries = new Map<string, number>();
  let [tries, failures, lastHeight] = [0, 0, 0];
  const isFull = (): boolean => max !== null && list.posts.length >= max;

  /** True when there is nothing left to read. */
  const step = async ({ page: rawPage, platform, isOwnLink }: ScanPage): Promise<boolean> => {
    const page = { evaluate: (script: string) => answer(rawPage.evaluate(script)) };
    let posts = await readPagePosts(page, platform, isOwnLink, true);
    let expanded = false;
    for (const post of posts) {
      if (!post.truncated || list.find(post)?.truncated === false) continue;
      const key = `${post.channel}\n${post.text}`;
      const tried = expandTries.get(key) ?? 0;
      if (tried >= EXPAND_TRIES) continue;
      if (isEnded()) return false;
      expandTries.set(key, tried + 1);
      expanded = (await showWholePost(page, platform, post.element, post.text)) || expanded;
    }
    if (expanded) posts = await readPagePosts(page, platform, isOwnLink, true);
    if (isEnded()) return false;

    const before = list.posts.length;
    const changed = new Set<StoredPost>();
    for (const { element: _element, ...post } of posts) {
      if (isFull() && !list.find(post)) continue;
      const entry = list.add(post, (added) => ({ ...added, id: randomUUID() }));
      if (entry) changed.add(entry);
    }
    if (changed.size > 0) onPosts([...changed]);
    if (isFull() || isEnough()) return true;

    const place = (await page.evaluate(SCROLL)) as {
      atEnd: boolean;
      height: number;
      hidden: boolean;
    };
    if (isEnded()) return false;
    onWaiting(place.hidden);
    const grew = list.posts.length > before || place.height > lastHeight;
    lastHeight = place.height;
    // A hidden page loads nothing, so that is not the end.
    if (!place.hidden) tries = place.atEnd && !grew ? tries + 1 : 0;
    onStep();
    return tries >= (list.posts.length === 0 ? FIRST_TRIES : END_TRIES);
  };

  while (!isEnded()) {
    if (!isHeld()) {
      const shown = deps.pageOf(accountId);
      if (shown?.blocked) return 'login';
      if (!shown || sourceUrl(shown.url) !== sourceUrl(url)) return 'moved';
      if (!shown.shown) onWaiting(true);
      else {
        try {
          if (await step(shown)) return 'end';
          failures = 0;
        } catch (err) {
          if (isEnded()) break;
          deps.logError(`Reading posts failed: ${String(err)}`);
          if (++failures >= ERROR_TRIES) return 'error';
        }
      }
    }
    if (!isEnded()) await delay(tries > 0 ? pauseMs * 1.7 : pauseMs);
  }
  return 'ended';
}
