import type { PostStatus } from '../posts/types';

/** Allowed changes of a target's status. "due" waits for the user to post by hand. */
const TRANSITIONS: Record<PostStatus, readonly PostStatus[]> = {
  draft: ['scheduled'],
  scheduled: ['draft', 'publishing', 'due', 'overdue'],
  publishing: ['posted', 'failed'],
  due: ['posted', 'skipped', 'overdue'],
  overdue: ['draft', 'scheduled', 'publishing', 'due', 'skipped'],
  failed: ['draft', 'scheduled', 'due'],
  posted: [],
  skipped: [],
};

export function canTransition(from: PostStatus, to: PostStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

/** Statuses that can get a new time. */
export function canSchedule(status: PostStatus): boolean {
  return status === 'scheduled' || canTransition(status, 'scheduled');
}

export function canUnschedule(status: PostStatus): boolean {
  return canTransition(status, 'draft');
}
