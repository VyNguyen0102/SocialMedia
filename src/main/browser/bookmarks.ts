import { randomUUID } from 'node:crypto';
import { BOOKMARK_NAME_MAX, cleanAddress, type Bookmark } from '../../shared/browser/bookmarks';
import { isWebUrl } from '../accounts/web-page';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';

export interface BookmarksRepository {
  /** Oldest first. */
  list(): Bookmark[];
  /** Adds the page, or renames it if the account has it already. */
  save(bookmark: Omit<Bookmark, 'id'>): void;
  delete(id: string): void;
}

export function createBookmarksRepository(getDb: () => Db): BookmarksRepository {
  return {
    list: () =>
      getDb()
        .prepare<[], Bookmark>(
          'SELECT id, account_id AS accountId, url, name FROM bookmarks ORDER BY created_at, rowid',
        )
        .all(),
    save({ accountId, url, name }) {
      if (!isWebUrl(url)) throw new CodedError('INVALID_ADDRESS', 'Not a web address');
      const address = cleanAddress(url);
      getDb()
        .prepare(
          `INSERT INTO bookmarks (id, account_id, url, name, created_at) VALUES (?, ?, ?, ?, ?)
           ON CONFLICT (account_id, url) DO UPDATE SET name = excluded.name`,
        )
        .run(
          ...[randomUUID(), accountId, address],
          ...[name.trim().slice(0, BOOKMARK_NAME_MAX) || address, new Date().toISOString()],
        );
    },
    delete: (id) => void getDb().prepare('DELETE FROM bookmarks WHERE id = ?').run(id),
  };
}
