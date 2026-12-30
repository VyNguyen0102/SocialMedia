import type { Platform } from '../accounts/types';
import type { VideoViolation } from '../media/video-rules';
import type { PostStatus } from '../posts/types';
import type { QueueRules, SlotProblem } from './slots';

/** Why a target was left unchanged. */
export type SkipReason =
  | { code: SlotProblem; rules: QueueRules }
  | { code: 'PAST_TIME' }
  | { code: 'WRONG_STATUS'; status: PostStatus }
  | { code: 'VIDEO'; violations: VideoViolation[] }
  | { code: 'NO_ACCOUNT' };

export interface SkippedTarget {
  id: string;
  accountName: string;
  reason: SkipReason;
  /** ISO time that would work. */
  suggestedSlot: string | null;
}

export interface ChangeResult {
  changed: string[];
  skipped: SkippedTarget[];
}

/** code is a Graph error code, or one of the app's own such as UNKNOWN_RESULT. */
export type PublishResult =
  | { ok: true; postId: string | null; permalink: string | null }
  | {
      ok: false;
      retryable: boolean;
      code: string | null;
      message: string;
      /** The platform is full for now. This does not count as an attempt. */
      retryAfterMs?: number;
    };

/** The app does not know whether the post is on the page. */
export const UNKNOWN_RESULT = 'UNKNOWN_RESULT';

/** A target that waits for the user. */
export interface WaitingTarget {
  id: string;
  postId: string;
  /** First words of the post. */
  title: string;
  accountName: string;
  status: PostStatus;
  scheduledAt: string;
  snoozedUntil: string | null;
  /** A personal profile: the user posts it. */
  byHand: boolean;
}

export interface SchedulerInfo {
  paused: boolean;
  /** Personal profiles whose time has come. */
  due: WaitingTarget[];
  /** Missed while the app was closed, asleep or paused. */
  overdue: WaitingTarget[];
}

/** Tabs of the status list. "scheduled" includes posts that are being published. */
export const STATUS_FILTERS = [
  'all',
  'draft',
  'scheduled',
  'due',
  'overdue',
  'posted',
  'failed',
  'skipped',
] as const;

export type StatusFilter = (typeof STATUS_FILTERS)[number];

export const STATUS_PAGE_SIZE = 50;
export const BULK_MAX = 500;

export interface TargetRow {
  id: string;
  postId: string;
  title: string;
  accountId: string | null;
  accountName: string;
  platform: Platform;
  status: PostStatus;
  /** When it goes out, or went out if it is posted. ISO time. */
  time: string | null;
  lastError: string | null;
  lastErrorCode: string | null;
  hasPermalink: boolean;
}

export interface TargetPage {
  rows: TargetRow[];
  counts: Record<StatusFilter, number>;
}

export interface PublishAttempt {
  id: number;
  attemptedAt: string;
  result: 'posted' | 'failed';
  errorCode: string | null;
  errorMessage: string | null;
}
