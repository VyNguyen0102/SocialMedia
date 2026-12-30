import type { AccountType, Platform } from '../accounts/types';
import type { MediaKind } from '../media/types';
import { POST_STATUSES, type PostStatus, type StatusCounts } from './types';

export const FACEBOOK_TEXT_MAX = 63_206;
export const IMAGES_MAX = 10;

export type PostProblem =
  | 'EMPTY_POST'
  | 'INVALID_LINK'
  | 'TEXT_TOO_LONG'
  | 'TOO_MANY_IMAGES'
  | 'TOO_MANY_VIDEOS'
  | 'MIXED_MEDIA';

/** Counts an emoji as one character, unlike String.length. */
export function countCharacters(text: string): number {
  return [...text].length;
}

export function hasFacebookTarget(accounts: { platform: Platform }[]): boolean {
  return accounts.some((account) => account.platform === 'facebook');
}

function isWebLink(link: string): boolean {
  return URL.canParse(link) && ['http:', 'https:'].includes(new URL(link).protocol);
}

function mediaProblem(kinds: MediaKind[]): PostProblem | null {
  const videos = kinds.filter((kind) => kind === 'video').length;
  if (videos > 0 && videos < kinds.length) return 'MIXED_MEDIA';
  if (videos > 1) return 'TOO_MANY_VIDEOS';
  return kinds.length > IMAGES_MAX ? 'TOO_MANY_IMAGES' : null;
}

/** Errors forbid saving; warnings do not. */
export function validatePost(post: {
  text: string;
  link: string;
  mediaKinds: MediaKind[];
  accounts: { platform: Platform; type: AccountType }[];
}): { errors: PostProblem[]; warnings: PostProblem[] } {
  const errors: PostProblem[] = [];
  const warnings: PostProblem[] = [];
  const link = post.link.trim();

  if (post.text.trim() === '' && link === '' && post.mediaKinds.length === 0) {
    errors.push('EMPTY_POST');
  }
  if (link !== '' && !isWebLink(link)) errors.push('INVALID_LINK');
  if (hasFacebookTarget(post.accounts) && countCharacters(post.text) > FACEBOOK_TEXT_MAX) {
    errors.push('TEXT_TOO_LONG');
  }
  const media = mediaProblem(post.mediaKinds);
  if (media) {
    // The user posts to personal profiles by hand and can still split the media.
    const publishes = post.accounts.some((account) => account.type === 'fanpage');
    (publishes ? errors : warnings).push(media);
  }
  return { errors, warnings };
}

export function countStatuses(targets: { status: PostStatus }[]): StatusCounts {
  const counts: StatusCounts = {};
  for (const status of POST_STATUSES) {
    const count = targets.filter((target) => target.status === status).length;
    if (count > 0) counts[status] = count;
  }
  return counts;
}

/** One status for the whole post. */
export function derivePostStatus(targets: { status: PostStatus }[]): PostStatus | 'mixed' {
  const statuses = Object.keys(countStatuses(targets)) as PostStatus[];
  return statuses.length > 1 ? 'mixed' : (statuses[0] ?? 'draft');
}

export function isDraft(targets: { status: PostStatus }[]): boolean {
  return derivePostStatus(targets) === 'draft';
}

/** Why the content of a post cannot be changed; null if it can. */
export function contentLock(targets: { status: PostStatus }[]): 'publishing' | 'posted' | null {
  const has = (status: PostStatus): boolean => targets.some((target) => target.status === status);
  return has('publishing') ? 'publishing' : has('posted') ? 'posted' : null;
}

const TITLE_MAX = 60;

/** First line of the post, cut to a title. */
export function titleText({ text, link }: { text: string; link: string }): string {
  const line = text.trim().split('\n')[0] || link;
  const characters = [...line];
  return characters.length > TITLE_MAX ? `${characters.slice(0, TITLE_MAX).join('')}…` : line;
}
