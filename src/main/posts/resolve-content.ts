import type { MediaItem } from '../../shared/media/types';
import type { Post } from '../../shared/posts/types';
import type { Account } from '../../shared/accounts/types';
import type { MediaService } from '../media/service';

export interface PostContent {
  text: string;
  link: string;
  media: MediaItem[];
}

/** What a post says on one account. SOC-18 adds texts and media per account here. */
export function resolveContent(
  post: Post,
  _account: Pick<Account, 'id'>,
  media: Pick<MediaService, 'get'>,
): PostContent {
  const ids = post.media.flatMap(({ id }) => id ?? []);
  return { text: post.text, link: post.link, media: ids.map((id) => media.get(id)) };
}

/** The text with the link at its end, unless the text already has it. */
export function withLink({ text, link }: PostContent, separator: string): string {
  if (link === '' || text.includes(link)) return text;
  return text.trim() === '' ? link : `${text}${separator}${link}`;
}
