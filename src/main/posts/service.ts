import { randomUUID } from 'node:crypto';
import type { MediaItem } from '../../shared/media/types';
import { contentLock, countStatuses, isDraft, validatePost } from '../../shared/posts/rules';
import type {
  DeletePostResult,
  Post,
  PostInput,
  PostMedia,
  PostStatus,
  PostTarget,
} from '../../shared/posts/types';
import type { AccountDeleteHook } from '../accounts/deletion';
import type { AccountsRepository } from '../accounts/repository';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';
import type { MediaService, MediaUsageProvider } from '../media/service';

export interface PostsService {
  /** Last changed first. */
  list(): Post[];
  get(id: string): Post;
  /** Creates or changes a post and returns its id. New targets are drafts. */
  save(input: PostInput): string;
  delete(id: string, confirmed: boolean): DeletePostResult;
  /** Keeps media that unfinished posts need. */
  mediaUsage: MediaUsageProvider;
  /** Keeps accounts that have scheduled posts. */
  accountDeleteHook: AccountDeleteHook;
}

export interface PostsServiceDeps {
  getDb: () => Db;
  accounts: Pick<AccountsRepository, 'get'>;
  media: Pick<MediaService, 'get'>;
}

const NEEDS_ACCOUNT: PostStatus[] = ['scheduled', 'due', 'overdue', 'publishing'];
const NEEDS_MEDIA: PostStatus[] = [...NEEDS_ACCOUNT, 'failed'];
const TITLE_MAX = 60;

function titleOf({ text, link }: Post): string {
  const line = text.trim().split('\n')[0] || link;
  const characters = [...line];
  return characters.length > TITLE_MAX ? `${characters.slice(0, TITLE_MAX).join('')}…` : line;
}

export function createPostsService({ getDb, accounts, media }: PostsServiceDeps): PostsService {
  /** Reads all posts, or the ones that match a condition on posts.id. */
  const read = (where = '', ...params: string[]): Post[] => {
    const db = getDb();
    const posts = db
      .prepare<string[], Omit<Post, 'media' | 'targets'>>(
        `SELECT id, text, link, updated_at AS updatedAt FROM posts ${where}
         ORDER BY updated_at DESC, rowid DESC`,
      )
      .all(...params);
    const byId = new Map(
      posts.map((post) => [post.id, { ...post, media: [], targets: [] } as Post]),
    );
    const filter = where.replace('posts.id', 'post_id');
    const mediaRows = db
      .prepare<string[], PostMedia & { postId: string }>(
        `SELECT post_id AS postId, media.id, sha256, COALESCE(original_name, deleted_name, '') AS name
         FROM post_media LEFT JOIN media ON media.id = media_id ${filter} ORDER BY position`,
      )
      .all(...params);
    for (const { postId, ...item } of mediaRows) byId.get(postId)?.media.push(item);
    const targetRows = db
      .prepare<string[], PostTarget & { postId: string }>(
        `SELECT post_id AS postId, id, account_id AS accountId, account_name AS accountName, status
         FROM post_targets ${filter} ORDER BY rowid`,
      )
      .all(...params);
    for (const { postId, ...target } of targetRows) byId.get(postId)?.targets.push(target);
    return [...byId.values()];
  };

  const get = (id: string): Post => {
    const [post] = read('WHERE posts.id = ?', id);
    if (!post) throw new CodedError('NOT_FOUND', 'Post not found');
    return post;
  };

  const postsWithMedia = (mediaId: string): Post[] =>
    read('WHERE posts.id IN (SELECT post_id FROM post_media WHERE media_id = ?)', mediaId);

  const writeMedia = (postId: string, mediaIds: string[]): void => {
    const db = getDb();
    db.prepare('DELETE FROM post_media WHERE post_id = ?').run(postId);
    const insert = db.prepare(
      'INSERT INTO post_media (post_id, position, media_id) VALUES (?, ?, ?)',
    );
    mediaIds.forEach((mediaId, position) => insert.run(postId, position, mediaId));
  };

  /** Targets that are being published or are finished stay, whatever the input says. */
  const writeTargets = (postId: string, before: PostTarget[], accountIds: string[]): void => {
    const db = getDb();
    const locked = contentLock(before) !== null;
    for (const { id, accountId, status } of before) {
      const removable = accountId !== null && !['publishing', 'posted'].includes(status);
      if (removable && !accountIds.includes(accountId)) {
        db.prepare('DELETE FROM post_targets WHERE id = ?').run(id);
      }
    }
    if (locked) return;
    const insert = db.prepare(
      'INSERT INTO post_targets (id, post_id, account_id, account_name) VALUES (?, ?, ?, ?)',
    );
    for (const accountId of new Set(accountIds)) {
      if (before.some((target) => target.accountId === accountId)) continue;
      insert.run(randomUUID(), postId, accountId, accounts.get(accountId).name);
    }
  };

  const save = (input: PostInput): string => {
    const db = getDb();
    const before = input.id === null ? null : get(input.id);
    const id = before?.id ?? randomUUID();
    const now = new Date().toISOString();
    const lock = contentLock(before?.targets ?? []);
    if (lock === 'publishing') {
      throw new CodedError('POST_PUBLISHING', 'Publishing in progress, try again later');
    }

    if (lock === null) {
      const { errors } = validatePost({
        text: input.text,
        link: input.link,
        mediaKinds: input.mediaIds.map((mediaId) => media.get(mediaId).kind),
        accounts: input.accountIds.map((accountId) => accounts.get(accountId)),
      });
      if (errors.length > 0) {
        throw new CodedError('INVALID_POST', `Post is not valid: ${errors.join(', ')}`);
      }
      db.prepare(
        `INSERT INTO posts (id, text, link, source, created_at, updated_at)
         VALUES (?, ?, ?, 'manual', ?, ?)
         ON CONFLICT (id) DO UPDATE
         SET text = excluded.text, link = excluded.link, updated_at = excluded.updated_at`,
      ).run(id, input.text, input.link.trim(), now, now);
      writeMedia(id, input.mediaIds);
    } else {
      db.prepare('UPDATE posts SET updated_at = ? WHERE id = ?').run(now, id);
    }
    writeTargets(id, before?.targets ?? [], input.accountIds);
    return id;
  };

  return {
    list: () => read(),
    get,
    save: (input) => getDb().transaction(() => save(input))(),

    delete(id, confirmed) {
      const { targets } = get(id);
      if (contentLock(targets) === 'publishing') return { status: 'publishing' };
      if (!isDraft(targets) && !confirmed) {
        return { status: 'needs_confirm', counts: countStatuses(targets) };
      }
      getDb().prepare('DELETE FROM posts WHERE id = ?').run(id);
      return { status: 'deleted' };
    },

    mediaUsage: {
      getUsage(mediaId) {
        const posts = postsWithMedia(mediaId);
        return {
          blocking: posts.flatMap((post) =>
            post.targets
              .filter(({ status }) => NEEDS_MEDIA.includes(status))
              .map(({ accountName, status }) => ({
                postTitle: titleOf(post),
                accountName,
                status,
              })),
          ),
          drafts: posts.filter((post) => isDraft(post.targets)).map(titleOf),
        };
      },
      release({ id, originalName }: MediaItem) {
        for (const post of postsWithMedia(id)) {
          if (isDraft(post.targets)) {
            const rest = post.media.map((item) => item.id).filter((item) => item !== null);
            writeMedia(
              post.id,
              rest.filter((item) => item !== id),
            );
          } else {
            getDb()
              .prepare('UPDATE post_media SET deleted_name = ? WHERE post_id = ? AND media_id = ?')
              .run(originalName, post.id, id);
          }
        }
      },
    },

    accountDeleteHook: {
      check(accountId) {
        const statuses = getDb()
          .prepare<[string], PostStatus>('SELECT status FROM post_targets WHERE account_id = ?')
          .pluck()
          .all(accountId);
        return statuses.filter((status) => NEEDS_ACCOUNT.includes(status)).length;
      },
      // The foreign key keeps the other targets, with the account's name.
      onDelete({ id }) {
        getDb()
          .prepare("DELETE FROM post_targets WHERE account_id = ? AND status = 'draft'")
          .run(id);
      },
    },
  };
}
