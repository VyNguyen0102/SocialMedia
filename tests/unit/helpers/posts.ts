import { createAccountsRepository } from '../../../src/main/accounts/repository';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import type { Db } from '../../../src/main/db/database';
import { migrate } from '../../../src/main/db/migrate';
import { createMediaService } from '../../../src/main/media/service';
import { createPostsService } from '../../../src/main/posts/service';
import { createTargetsRepository } from '../../../src/main/scheduler/targets';
import type { PostStatus } from '../../../src/shared/posts/types';

/** Accounts, posts and their targets in one database, with a clock the test sets. */
export function setupPosts(db: Db, start = new Date(2027, 0, 10, 9, 0)) {
  migrate(db, bundledMigrations);
  const getDb = () => db;
  const clock = { now: start };
  const accounts = createAccountsRepository(getDb);
  const media = createMediaService({ getDb, folder: '/unused' });
  const posts = createPostsService({ getDb, accounts, media });
  const video = { refused: [] as string[], errors: [] as string[] };
  const targets = createTargetsRepository({
    getDb,
    accounts,
    now: () => clock.now,
    logError: (message) => void video.errors.push(message),
    checkVideo: ({ accountName }) =>
      video.refused.includes(accountName)
        ? [{ code: 'ONE_VIDEO', severity: 'error', params: {} }]
        : [],
  });

  const account = (name: string, type: 'fanpage' | 'personal' = 'fanpage') =>
    accounts.create({ platform: 'facebook', type, name, externalId: name }).id;
  /** Creates a post with one target and returns the target's id. */
  const target = (accountId: string, status: PostStatus = 'draft', at: Date | null = null) => {
    const postId = posts.save({
      ...{ id: null, text: 'Hello', link: '', mediaIds: [], accountIds: [accountId] },
    });
    const id = posts.get(postId).targets[0]?.id ?? '';
    const time = at?.toISOString() ?? null;
    db.prepare(
      'UPDATE post_targets SET status = ?, scheduled_at = ?, posted_at = ? WHERE id = ?',
    ).run(status, time, status === 'posted' ? time : null, id);
    return id;
  };
  const row = (id: string) =>
    db.prepare('SELECT * FROM post_targets WHERE id = ?').get(id) as Record<string, unknown>;
  const minutes = (count: number) => new Date(clock.now.getTime() + count * 60_000);
  const all = (sql: string): unknown[] => db.prepare(sql).all();
  return { all, video, clock, accounts, media, posts, targets, account, target, row, minutes };
}
