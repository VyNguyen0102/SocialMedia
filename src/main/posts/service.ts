import { randomUUID } from 'node:crypto';
import type { MediaItem } from '../../shared/media/types';
import {
  applyVariation,
  contentLock,
  countStatuses,
  isDraft,
  titleText,
  validatePost,
} from '../../shared/posts/rules';
import type {
  DeletePostResult,
  DraftInput,
  Post,
  PostInput,
  PostMedia,
  PostSource,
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
  /** Creates all drafts or none. Returns their ids. */
  createDrafts(drafts: DraftInput[], source: PostSource): string[];
  /** Adds media to a post, or to one account's version. Throws if the post cannot change. */
  attachMedia(postId: string, accountId: string | null, mediaId: string): void;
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
  /** Ends posting by hand, if it is going on for this target. */
  cancelAssisted?: (targetId: string) => void;
}

const NEEDS_ACCOUNT: PostStatus[] = ['scheduled', 'due', 'overdue', 'publishing'];
const NEEDS_MEDIA: PostStatus[] = [...NEEDS_ACCOUNT, 'failed'];

export function createPostsService({
  getDb,
  accounts,
  media,
  cancelAssisted = () => undefined,
}: PostsServiceDeps): PostsService {
  const mediaOf = (id: string): PostMedia =>
    getDb()
      .prepare<[string], PostMedia>(
        'SELECT id, sha256, original_name AS name FROM media WHERE id = ?',
      )
      .get(id) ?? { id: null, name: '', sha256: null };

  /** Reads all posts, or the ones that match a condition on posts.id. */
  const read = (where = '', ...params: string[]): Post[] => {
    const db = getDb();
    const posts = db
      .prepare<string[], Omit<Post, 'media' | 'targets' | 'variations'>>(
        `SELECT id, text, link, updated_at AS updatedAt FROM posts ${where}
         ORDER BY updated_at DESC, rowid DESC`,
      )
      .all(...params);
    const byId = new Map(
      posts.map((post) => [post.id, { ...post, media: [], targets: [], variations: [] } as Post]),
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
        `SELECT post_id AS postId, id, account_id AS accountId, account_name AS accountName, status,
           scheduled_at AS scheduledAt, last_error AS lastError,
           (SELECT type FROM accounts WHERE accounts.id = account_id) AS accountType
         FROM post_targets ${filter} ORDER BY rowid`,
      )
      .all(...params);
    for (const { postId, ...target } of targetRows) byId.get(postId)?.targets.push(target);
    const variationRows = db
      .prepare<string[], { postId: string; accountId: string; text: string | null; ids: string }>(
        `SELECT post_id AS postId, account_id AS accountId, text, media_ids AS ids
         FROM post_variations ${filter} ORDER BY rowid`,
      )
      .all(...params);
    for (const { postId, accountId, text, ids } of variationRows) {
      const media = ids === null ? null : (JSON.parse(ids) as string[]).map(mediaOf);
      byId.get(postId)?.variations.push({ accountId, text, media });
    }
    return [...byId.values()];
  };

  const get = (id: string): Post => {
    const [post] = read('WHERE posts.id = ?', id);
    if (!post) throw new CodedError('NOT_FOUND', 'Post not found');
    return post;
  };

  const postsWithMedia = (mediaId: string): Post[] =>
    read(
      `WHERE posts.id IN (
         SELECT post_id FROM post_media WHERE media_id = ? UNION
         SELECT post_id FROM post_variations, json_each(media_ids) WHERE value = ?)`,
      mediaId,
      mediaId,
    );

  const writeMedia = (postId: string, mediaIds: string[]): void => {
    const db = getDb();
    db.prepare('DELETE FROM post_media WHERE post_id = ?').run(postId);
    const insert = db.prepare(
      'INSERT INTO post_media (post_id, position, media_id) VALUES (?, ?, ?)',
    );
    mediaIds.forEach((mediaId, position) => insert.run(postId, position, mediaId));
  };

  const writeVariations = (postId: string, input: PostInput): void => {
    const db = getDb();
    db.prepare('DELETE FROM post_variations WHERE post_id = ?').run(postId);
    const insert = db.prepare('INSERT INTO post_variations VALUES (?, ?, ?, ?, ?)');
    for (const { accountId, text, mediaIds } of input.variations ?? []) {
      if (!input.accountIds.includes(accountId) || (text === null && mediaIds === null)) continue;
      const ids = mediaIds && JSON.stringify(mediaIds);
      insert.run(postId, accountId, text, ids, new Date().toISOString());
    }
  };

  /** Throws unless the post is valid for all accounts, with their own content. */
  const check = ({ text, link, mediaIds, accountIds, variations = [] }: PostInput): void => {
    const targets = accountIds.map((id) => accounts.get(id));
    const base = { text, media: mediaIds };
    const verify = (content: { text: string; media: string[] }, on: typeof targets): void => {
      const { errors } = validatePost({
        text: content.text,
        link,
        mediaKinds: content.media.map((id) => media.get(id).kind),
        accounts: on,
      });
      if (errors.length === 0) return;
      const where = content === base ? '' : ` on ${on.map(({ name }) => name).join()}`;
      throw new CodedError('INVALID_POST', `Post is not valid${where}: ${errors.join(', ')}`);
    };
    // The other accounts have content of their own, which is checked below.
    const own = variations.map(({ accountId }) => accountId);
    const onBase = targets.filter(({ id }) => !own.includes(id));
    if (onBase.length > 0 || targets.length === 0) verify(base, onBase);
    for (const { accountId, text: ownText, mediaIds: ownMedia } of variations) {
      const target = targets.find(({ id }) => id === accountId);
      if (target) verify(applyVariation(base, { text: ownText, media: ownMedia }), [target]);
    }
  };

  const dropFromVariations = ({ id: postId, variations }: Post, mediaId: string): void => {
    const update = getDb().prepare(
      'UPDATE post_variations SET media_ids = ? WHERE post_id = ? AND account_id = ?',
    );
    for (const { accountId, media: own } of variations) {
      const ids = own?.flatMap(({ id }) => (id === null || id === mediaId ? [] : id));
      if (ids) update.run(JSON.stringify(ids), postId, accountId);
    }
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
      `INSERT INTO post_targets (id, post_id, account_id, account_name, updated_at)
       VALUES (?, ?, ?, ?, ?)`,
    );
    for (const accountId of new Set(accountIds)) {
      if (before.some((target) => target.accountId === accountId)) continue;
      const { name } = accounts.get(accountId);
      insert.run(randomUUID(), postId, accountId, name, new Date().toISOString());
    }
  };

  const save = (input: PostInput, source: PostSource = 'manual'): string => {
    const db = getDb();
    const before = input.id === null ? null : get(input.id);
    const id = before?.id ?? randomUUID();
    const now = new Date().toISOString();
    const lock = contentLock(before?.targets ?? []);
    if (lock === 'publishing') {
      throw new CodedError('POST_PUBLISHING', 'Publishing in progress, try again later');
    }

    if (lock === null) {
      check(input);
      db.prepare(
        `INSERT INTO posts (id, text, link, source, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE
         SET text = excluded.text, link = excluded.link, updated_at = excluded.updated_at`,
      ).run(id, input.text, input.link.trim(), source, now, now);
      writeMedia(id, input.mediaIds);
      writeVariations(id, input);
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

    createDrafts: (drafts, source) =>
      getDb().transaction(() =>
        drafts.map(({ sampleIds = [], ...draft }) => {
          const id = save({ id: null, mediaIds: [], ...draft }, source);
          // Samples that were deleted meanwhile are left out.
          const link = getDb().prepare(
            'INSERT OR IGNORE INTO post_samples SELECT ?, id FROM samples WHERE id = ?',
          );
          for (const sampleId of sampleIds) link.run(id, sampleId);
          return id;
        }),
      )(),

    attachMedia: (postId, accountId, mediaId) =>
      getDb().transaction(() => {
        const post = get(postId);
        if (contentLock(post.targets) !== null) {
          throw new CodedError('INVALID_POST', 'The post can no longer be changed');
        }
        const idsOf = (items: PostMedia[]): string[] => items.flatMap((item) => item.id ?? []);
        const add = (items: PostMedia[]): string[] => [...new Set([...idsOf(items), mediaId])];
        const variations = post.variations.map((own) => ({
          ...{ accountId: own.accountId, text: own.text, mediaIds: own.media && idsOf(own.media) },
        }));
        if (accountId !== null) {
          const own = post.variations.find((item) => item.accountId === accountId);
          const mediaIds = add(own?.media ?? post.media);
          const rest = variations.filter((item) => item.accountId !== accountId);
          variations.splice(0, variations.length, ...rest, {
            ...{ accountId, text: own?.text ?? null, mediaIds },
          });
        }
        save({
          ...{ id: postId, text: post.text, link: post.link, variations },
          mediaIds: accountId === null ? add(post.media) : idsOf(post.media),
          accountIds: post.targets.flatMap((target) => target.accountId ?? []),
        });
      })(),

    delete(id, confirmed) {
      const { targets } = get(id);
      // Posting by hand waits for the user, so only the app's own publishing blocks.
      const automatic = getDb()
        .prepare(
          `SELECT 1 FROM post_targets
           WHERE post_id = ? AND status = 'publishing' AND assisted_from_status IS NULL`,
        )
        .get(id);
      if (automatic) return { status: 'publishing' };
      if (!isDraft(targets) && !confirmed) {
        return { status: 'needs_confirm', counts: countStatuses(targets) };
      }
      for (const target of targets) cancelAssisted(target.id);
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
                postTitle: titleText(post),
                accountName,
                status,
              })),
          ),
          drafts: posts.filter((post) => isDraft(post.targets)).map(titleText),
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
            dropFromVariations(post, id);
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
