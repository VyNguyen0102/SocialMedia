import type { Platform } from '../accounts/types';
import type { PostStatus } from '../posts/types';

const STARTS: readonly PostStatus[] = ['draft', 'scheduled', 'due', 'overdue'];

/** Statuses from which the user can post by hand with the app's help. */
export function canAssist(status: PostStatus): boolean {
  return STARTS.includes(status);
}

/**
 * What the app could not do:
 * COMPOSER: the box for a new post was not found.
 * TEXT: the page changed the text.
 * MEDIA: some files are not attached.
 * CAPTION: the files are attached, but the website asks for the text only later.
 */
export type AssistedProblem = 'COMPOSER' | 'TEXT' | 'MEDIA' | 'CAPTION';

export type AssistedStop = 'LOGGED_OUT' | 'CHECKPOINT' | 'ERROR';

export interface AssistedInfo {
  targetId: string;
  accountId: string;
  platform: Platform;
  /** review: the user checks the post and clicks Post on the website. */
  phase: 'working' | 'review' | 'stopped';
  problem: AssistedProblem | null;
  /** Names in the fallback folder's style, like 02.png. */
  missingFiles: string[];
  stop: AssistedStop | null;
  /** The user tried to start another post on this account. */
  busy: boolean;
  /** The user's own selector file has mistakes and is not used. */
  selectorsInvalid: boolean;
}

export type AssistedOutcome = 'posted' | 'skipped' | 'cancelled';
