import type { Account, DeleteAccountResult } from '../../shared/accounts/types';
import type { Db } from '../db/database';
import type { SecretStore } from '../secrets/store';
import type { AccountsRepository } from './repository';

/** Lets features that own account data take part in deleting an account. */
export interface AccountDeleteHook {
  /** Number of items that forbid the deletion, such as scheduled posts. */
  check?(accountId: string): number;
  /** Runs before the deletion, for example to close open windows. */
  beforeDelete?(account: Account): void;
  /** Runs inside the delete transaction; throwing cancels the deletion. */
  onDelete?(account: Account): void;
}

export interface PartitionCleaner {
  /** Clears a session that may be in use and removes its folder. */
  clear(partition: string): Promise<void>;
  /** Removes the folder of a session that was not opened since the app started. */
  removeFolder(partition: string): Promise<void>;
}

export interface AccountDeletionDeps {
  getDb: () => Db;
  accounts: AccountsRepository;
  secrets: Pick<SecretStore, 'deleteByOwner'>;
  partitions: PartitionCleaner;
  removeAvatar: (path: string) => Promise<void>;
  logError?: (message: string) => void;
}

export interface AccountDeletion {
  addHook(hook: AccountDeleteHook): void;
  countBlocking(accountId: string): number;
  deleteAccount(accountId: string): Promise<DeleteAccountResult>;
  /** Finishes earlier deletions. Call at startup, before any account session is opened. */
  retryPendingCleanup(): Promise<void>;
}

interface CleanupRow {
  id: number;
  target: string;
}

export function createAccountDeletion({
  getDb,
  accounts,
  secrets,
  partitions,
  removeAvatar,
  logError = console.error,
}: AccountDeletionDeps): AccountDeletion {
  const hooks: AccountDeleteHook[] = [];

  const countBlocking = (accountId: string): number =>
    hooks.reduce((sum, hook) => sum + (hook.check?.(accountId) ?? 0), 0);

  /** Returns whether it worked; a failure is logged and noted in the row. */
  const cleanUp = async (
    { id, target }: CleanupRow,
    remove: (partition: string) => Promise<void>,
  ): Promise<boolean> => {
    try {
      await remove(target);
      return true;
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      logError(`Could not remove browser data ${target}: ${reason}`);
      getDb()
        .prepare('UPDATE pending_cleanup SET attempts = attempts + 1, last_error = ? WHERE id = ?')
        .run(reason, id);
      return false;
    }
  };

  return {
    addHook: (hook) => void hooks.push(hook),
    countBlocking,

    async deleteAccount(accountId) {
      const account = accounts.get(accountId);
      const blocking = countBlocking(accountId);
      if (blocking > 0) return { deleted: false, blocking };
      for (const hook of hooks) hook.beforeDelete?.(account);

      const db = getDb();
      const cleanup = db.transaction((): CleanupRow | null => {
        for (const hook of hooks) hook.onDelete?.(account);
        db.prepare('DELETE FROM accounts WHERE id = ?').run(accountId);
        secrets.deleteByOwner('account', accountId);
        if (account.partition === null) return null;
        const { lastInsertRowid } = db
          .prepare(
            "INSERT INTO pending_cleanup (kind, target, created_at) VALUES ('partition_dir', ?, ?)",
          )
          .run(account.partition, new Date().toISOString());
        return { id: Number(lastInsertRowid), target: account.partition };
      })();

      // The row stays until the next start: when the app quits, Chromium can create
      // the folder of a used session again, with an empty cache index.
      if (cleanup) await cleanUp(cleanup, (partition) => partitions.clear(partition));
      if (account.avatarPath !== null) {
        await removeAvatar(account.avatarPath).catch((err: unknown) =>
          logError(`Could not remove avatar ${account.avatarPath}: ${String(err)}`),
        );
      }
      return { deleted: true };
    },

    async retryPendingCleanup() {
      const rows = getDb()
        .prepare<[], CleanupRow>(
          "SELECT id, target FROM pending_cleanup WHERE kind = 'partition_dir'",
        )
        .all();
      for (const row of rows) {
        const removed = await cleanUp(row, (partition) => partitions.removeFolder(partition));
        if (removed) getDb().prepare('DELETE FROM pending_cleanup WHERE id = ?').run(row.id);
      }
    },
  };
}
