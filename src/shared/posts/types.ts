import type { AccountType } from '../accounts/types';

/** A target starts as a draft. The scheduler (SOC-27) sets the other values. */
export const POST_STATUSES = [
  'draft',
  'scheduled',
  'due',
  'overdue',
  'publishing',
  'posted',
  'failed',
  'skipped',
] as const;

export type PostStatus = (typeof POST_STATUSES)[number];

export interface PostMedia {
  /** Null if the media was deleted after the post was published. */
  id: string | null;
  name: string;
  sha256: string | null;
}

export interface PostTarget {
  id: string;
  /** Null if the account was deleted. */
  accountId: string | null;
  accountName: string;
  /** Null if the account was deleted. */
  accountType: AccountType | null;
  status: PostStatus;
  /** ISO time. */
  scheduledAt: string | null;
  lastError: string | null;
}

export interface Post {
  id: string;
  text: string;
  link: string;
  updatedAt: string;
  /** In the order of the post. */
  media: PostMedia[];
  targets: PostTarget[];
  variations: PostVariation[];
}

/** Other text or media for one account. Null means the post's own. */
export interface PostVariation {
  accountId: string;
  text: string | null;
  /** An empty list means no media. */
  media: PostMedia[] | null;
}

export type PostSource = 'manual' | 'llm' | 'excel';

/** A post made by the app. */
export interface DraftInput {
  text: string;
  link: string;
  accountIds: string[];
  mediaIds?: string[];
  /** Samples the post is based on. */
  sampleIds?: string[];
}

export interface PostInput {
  /** Null creates a post. */
  id: string | null;
  text: string;
  link: string;
  mediaIds: string[];
  accountIds: string[];
  /** Only for accounts in accountIds; others are ignored. */
  variations?: { accountId: string; text: string | null; mediaIds: string[] | null }[];
}

export type StatusCounts = Partial<Record<PostStatus, number>>;

export type DeletePostResult =
  | { status: 'deleted' }
  /** The post has targets that are not drafts. */
  | { status: 'needs_confirm'; counts: StatusCounts }
  | { status: 'publishing' };
