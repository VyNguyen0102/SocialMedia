import type { Platform } from '../accounts/types';

/** Why a bookmark was not read, or not to the end. */
export type FetchReason =
  | 'login'
  /** The website asked for a login at an earlier bookmark of the account. */
  | 'accountStopped'
  | 'unavailable'
  | 'error'
  /** The user is posting with this account. */
  | 'inUse'
  | 'stopped'
  /** The page was read with another bookmark. */
  | 'same';

export interface FetchItem {
  bookmarkId: string;
  accountId: string;
  name: string;
  url: string;
  status: 'waiting' | 'running' | 'done' | 'failed' | 'skipped';
  reason: FetchReason | null;
  /** Never read before: the whole page is read, and only its best posts are saved. */
  first: boolean;
  read: number;
  added: number;
  /** Posts whose whole text could not be read. */
  unsaved: { channel: string; text: string }[];
}

/** One pass over the bookmarks of all accounts. */
export interface Fetch {
  status: 'running' | 'paused' | 'done';
  startedAt: string;
  /** The page is not on the screen, so it loads nothing. */
  waiting: boolean;
  items: FetchItem[];
  /** Accounts without a bookmark that can be read. */
  left: { accountId: string; name: string; platform: Platform }[];
}

export type FetchAction = 'pause' | 'resume' | 'stop' | 'close';

/** When the bookmark's page was last read; null if never. */
export interface BookmarkState {
  bookmarkId: string;
  /** False for feeds, pages without posts and Instagram. */
  readable: boolean;
  readAt: string | null;
}

export const isIdList = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((id) => typeof id === 'string' && id.length <= 100);
