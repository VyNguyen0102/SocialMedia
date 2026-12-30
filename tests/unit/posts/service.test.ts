import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { createAccountsRepository } from '../../../src/main/accounts/repository';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createMediaService } from '../../../src/main/media/service';
import { createPostsService } from '../../../src/main/posts/service';
import type { PostInput, PostStatus } from '../../../src/shared/posts/types';
import { useTempDb } from '../helpers/temp-db';

const { openDb, tempPath } = useTempDb();

function setup(path = tempPath()) {
  const db = openDb(path);
  migrate(db, bundledMigrations);
  const accounts = createAccountsRepository(() => db);
  const media = createMediaService({ getDb: () => db, folder: `${path}-media` });
  const posts = createPostsService({ getDb: () => db, accounts, media });
  media.setUsageProvider(posts.mediaUsage);

  const addPage = (name: string) =>
    accounts.create({ platform: 'facebook', type: 'fanpage', name, externalId: name }).id;
  const addImage = (name: string) => {
    const id = randomUUID();
    db.prepare(
      `INSERT INTO media (id, kind, file_path, sha256, mime, width, height, size, source, original_name, created_at)
       VALUES (?, 'image', ?, ?, 'image/png', 1, 1, 1, 'upload', ?, '')`,
    ).run(id, `${id}.png`, id, name);
    return id;
  };
  const save = (input: Partial<PostInput>) =>
    posts.save({ id: null, text: 'Hello', link: '', mediaIds: [], accountIds: [], ...input });
  const setStatus = (accountId: string, status: PostStatus) =>
    db.prepare('UPDATE post_targets SET status = ? WHERE account_id = ?').run(status, accountId);
  const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
  return { path, db, accounts, media, posts, addPage, addImage, save, setStatus, count };
}

describe('saving', () => {
  it('TC-5: posts survive a restart, and deleting removes everything', () => {
    const t = setup();
    const [a, b] = [t.addPage('A'), t.addPage('B')];
    const [one, two] = [t.addImage('1.png'), t.addImage('2.png')];
    const id = t.save({ link: ' https://x.com ', mediaIds: [two, one], accountIds: [a, b] });
    t.save({ id, text: 'Edited 😀', mediaIds: [two, one], accountIds: [b] });
    t.db.close();

    const again = setup(t.path);
    expect(again.posts.get(id)).toMatchObject({
      text: 'Edited 😀',
      link: '',
      media: [{ id: two, name: '2.png' }, { id: one }],
      targets: [{ accountId: b, accountName: 'B', status: 'draft' }],
    });
    expect(again.posts.delete(id, false)).toEqual({ status: 'deleted' });
    for (const table of ['posts', 'post_media', 'post_targets']) expect(again.count(table)).toBe(0);
  });

  it('refuses posts that are not valid and changes nothing', () => {
    const t = setup();
    const id = t.save({ text: 'Good' });
    expect(() => t.save({ id, text: '' })).toThrow('EMPTY_POST');
    expect(() => t.save({ id, text: 'x', accountIds: ['unknown'] })).toThrow('Account not found');
    expect(() => t.save({ id, text: 'x', mediaIds: ['unknown'] })).toThrow('Media not found');
    expect(() => t.save({ id: 'unknown' })).toThrow('Post not found');
    expect(t.posts.list()).toMatchObject([{ id, text: 'Good' }]);
  });

  it('TC-9: published content is locked', () => {
    const t = setup();
    const [a, b, c] = [t.addPage('A'), t.addPage('B'), t.addPage('C')];
    const id = t.save({ accountIds: [a, b] });

    t.setStatus(a, 'scheduled');
    t.setStatus(b, 'failed');
    t.save({ id, text: 'Changed', accountIds: [a, b] });
    expect(t.posts.get(id)).toMatchObject({
      text: 'Changed',
      targets: [{ status: 'scheduled' }, { status: 'failed' }],
    });
    expect(t.posts.delete(id, false)).toEqual({
      status: 'needs_confirm',
      counts: { scheduled: 1, failed: 1 },
    });

    t.setStatus(a, 'posted');
    t.save({ id, text: 'Again', accountIds: [c] }); // The posted target cannot be removed.
    expect(t.posts.get(id)).toMatchObject({ text: 'Changed', targets: [{ accountId: a }] });

    t.setStatus(a, 'publishing');
    expect(() => t.save({ id, text: 'Again' })).toThrow('Publishing in progress');
    expect(t.posts.delete(id, true)).toEqual({ status: 'publishing' });
    t.setStatus(a, 'posted');
    expect(t.posts.delete(id, true)).toEqual({ status: 'deleted' });
  });
});

describe('deleting accounts and media', () => {
  it('TC-10: finished posts keep the names', async () => {
    const t = setup();
    const [a, b] = [t.addPage('A'), t.addPage('B')];
    const image = t.addImage('beach.png');
    const id = t.save({ mediaIds: [image], accountIds: [a, b] });
    t.setStatus(a, 'posted');
    expect(() =>
      t.db
        .prepare(
          `INSERT INTO post_targets (id, post_id, account_id, account_name) VALUES ('x', ?, ?, '')`,
        )
        .run(id, a),
    ).toThrow('UNIQUE');

    expect(await t.media.delete(image, false)).toEqual({ status: 'deleted' });
    expect(t.posts.get(id).media).toEqual([{ id: null, name: 'beach.png', sha256: null }]);

    for (const accountId of [a, b]) {
      expect(t.posts.accountDeleteHook.check?.(accountId)).toBe(0);
      t.posts.accountDeleteHook.onDelete?.(t.accounts.get(accountId));
      t.db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
    }
    expect(t.posts.get(id).targets).toMatchObject([
      { accountId: null, accountName: 'A', status: 'posted' },
    ]);
  });

  it('scheduled posts block both', async () => {
    const t = setup();
    const a = t.addPage('A');
    const image = t.addImage('x.png');
    t.save({ text: 'Sale\nmore', mediaIds: [image], accountIds: [a] });
    t.setStatus(a, 'due');
    expect(t.posts.accountDeleteHook.check?.(a)).toBe(1);
    expect(await t.media.delete(image, true)).toEqual({
      status: 'blocked',
      usages: [{ postTitle: 'Sale', accountName: 'A', status: 'due' }],
    });
  });

  it('drafts lose the media after a confirmation', async () => {
    const t = setup();
    const [one, two, three] = [t.addImage('1'), t.addImage('2'), t.addImage('3')];
    const id = t.save({ text: 'Draft', mediaIds: [one, two, three] });
    expect(await t.media.delete(two, false)).toEqual({
      status: 'needs_confirm',
      drafts: ['Draft'],
    });
    expect(await t.media.delete(two, true)).toEqual({ status: 'deleted' });
    expect(t.posts.get(id).media.map((item) => item.id)).toEqual([one, three]);
    expect(t.db.prepare('SELECT position FROM post_media').pluck().all()).toEqual([0, 1]);
  });
});
