import type { PublishedPost, SamplePlatform } from '../../shared/samples/types';
import { SAMPLE_PLATFORMS } from '../../shared/samples/types';
import { localDay } from '../../shared/samples/rules';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';
import type { MediaService } from '../media/service';
import { resolveContent } from '../posts/resolve-content';
import type { PostsService } from '../posts/service';
import { isPostAddress } from '../scheduler/status-view';

interface Row {
  postId: string;
  accountId: string | null;
  accountName: string;
  platform: string;
  permalink: string | null;
  postedAt: string | null;
}

/** What a published post says on one account, ready to become a sample. */
export function createPublishedPostReader({
  getDb,
  posts,
  media,
}: {
  getDb: () => Db;
  posts: Pick<PostsService, 'get'>;
  media: Pick<MediaService, 'get'>;
}): (targetId: string) => PublishedPost {
  return (targetId) => {
    const row = getDb()
      .prepare<[string], Row>(
        `SELECT post_id AS postId, account_id AS accountId, account_name AS accountName,
           account_platform AS platform, permalink, posted_at AS postedAt
         FROM post_targets WHERE id = ? AND status = 'posted'`,
      )
      .get(targetId);
    const platform = SAMPLE_PLATFORMS.find(
      (name): name is SamplePlatform => name === row?.platform,
    );
    if (!row || !platform) throw new CodedError('NOT_FOUND', 'No published post for the library');
    const content = resolveContent(posts.get(row.postId), { id: row.accountId ?? '' }, media);
    return {
      ...{ platform, text: content.text, channel: row.accountName },
      link: isPostAddress(row.permalink) ? row.permalink : '',
      publishedOn: row.postedAt === null ? null : localDay(new Date(row.postedAt)),
      images: content.media
        .filter(({ kind }) => kind === 'image')
        .map(({ id, originalName, sha256 }) => ({ id, name: originalName, sha256 })),
    };
  };
}
