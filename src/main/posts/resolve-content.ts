import { applyVariation } from '../../shared/posts/rules';
import type { MediaItem } from '../../shared/media/types';
import type { Post } from '../../shared/posts/types';
import type { Account } from '../../shared/accounts/types';
import type { MediaService } from '../media/service';

export interface PostContent {
  text: string;
  link: string;
  media: MediaItem[];
}

/** What a post says on one account. */
export function resolveContent(
  post: Post,
  account: Pick<Account, 'id'>,
  media: Pick<MediaService, 'get'>,
): PostContent {
  const own = post.variations.find(({ accountId }) => accountId === account.id);
  const content = applyVariation(post, own);
  const ids = content.media.flatMap(({ id }) => id ?? []);
  return { text: content.text, link: post.link, media: ids.map((id) => media.get(id)) };
}
