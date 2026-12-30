import type { AccountType, Platform } from '../accounts/types';
import type { MediaKind } from '../media/types';
import { countText, MEDIA_MAX, publishedText, TEXT_MAX, withLink } from '../platforms/limits';
import { POST_STATUSES, type PostStatus, type StatusCounts } from './types';

export type PostProblem =
  | 'EMPTY_POST'
  | 'INVALID_LINK'
  | 'TEXT_TOO_LONG'
  | 'TOO_MANY_IMAGES'
  | 'TOO_MANY_VIDEOS'
  | 'MIXED_MEDIA'
  | 'INSTAGRAM_TEXT'
  | 'INSTAGRAM_NEEDS_MEDIA'
  | 'INSTAGRAM_TOO_MANY'
  | 'THREADS_TEXT'
  | 'THREADS_TOO_MANY';

/** Counts an emoji as one character, unlike String.length. */
export function countCharacters(text: string): number {
  return [...text].length;
}

export function isWebLink(link: string): boolean {
  return URL.canParse(link) && ['http:', 'https:'].includes(new URL(link).protocol);
}

function mediaProblem(kinds: MediaKind[]): PostProblem | null {
  const videos = kinds.filter((kind) => kind === 'video').length;
  if (videos > 0 && videos < kinds.length) return 'MIXED_MEDIA';
  if (videos > 1) return 'TOO_MANY_VIDEOS';
  return kinds.length > MEDIA_MAX.facebook ? 'TOO_MANY_IMAGES' : null;
}

/** The content of a post on one account. */
export function applyVariation<M>(
  base: { text: string; media: M[] },
  variation: { text: string | null; media: M[] | null } | undefined,
): { text: string; media: M[] } {
  return { text: variation?.text ?? base.text, media: variation?.media ?? base.media };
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

  const count = post.mediaKinds.length;
  const isOn = (platform: Platform): boolean =>
    post.accounts.some((account) => account.platform === platform);
  const isTooLong = (platform: Platform): boolean => {
    return post.accounts.some((account) => {
      if (account.platform !== platform) return false;
      // On the website the link is always part of the text.
      const text =
        account.type === 'personal'
          ? withLink({ text: post.text, link }, '\n\n')
          : publishedText(platform, { text: post.text, link, hasMedia: count > 0 });
      return countText(platform, text) > TEXT_MAX[platform];
    });
  };
  if (isTooLong('facebook')) errors.push('TEXT_TOO_LONG');
  if (isTooLong('instagram')) errors.push('INSTAGRAM_TEXT');
  if (isTooLong('threads')) errors.push('THREADS_TEXT');
  if (isOn('instagram')) {
    if (count === 0 && !errors.includes('EMPTY_POST')) errors.push('INSTAGRAM_NEEDS_MEDIA');
    if (count > MEDIA_MAX.instagram) errors.push('INSTAGRAM_TOO_MANY');
  }
  if (isOn('threads') && count > MEDIA_MAX.threads) errors.push('THREADS_TOO_MANY');
  const media = mediaProblem(post.mediaKinds);
  if (media && (isOn('facebook') || post.accounts.length === 0)) {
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
