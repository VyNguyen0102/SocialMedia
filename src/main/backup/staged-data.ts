import type { Account } from '../../shared/accounts/types';
import type { SecretEntry } from '../../shared/secrets/types';
import { tokenName } from '../accounts/token-name';
import type { Db } from '../db/database';
import { createSecretStore, type Cipher } from '../secrets/store';

type KnownAccount = Pick<Account, 'id' | 'platform' | 'authMode' | 'externalId' | 'partition'>;

interface StoredSecret {
  owner_type: string;
  owner_id: string;
  name: string;
  ciphertext: Buffer;
  updated_at: string;
}

function accountsOf(db: Db): KnownAccount[] {
  return db
    .prepare<[], KnownAccount>(
      `SELECT id, platform, auth_mode AS authMode, external_id AS externalId, partition FROM accounts`,
    )
    .all();
}

/** The restored account that is the same as a current one, whatever its id is. */
function findSame(account: KnownAccount, restored: KnownAccount[]): KnownAccount | undefined {
  const { authMode, partition, platform, externalId } = account;
  return restored.find(
    (other) =>
      other.authMode === authMode &&
      (authMode === 'browser'
        ? other.partition === partition
        : externalId !== null && other.platform === platform && other.externalId === externalId),
  );
}

/** Copies the secrets of this computer that still belong to something. */
function keepSecrets(current: Db, staged: Db): void {
  const restored = accountsOf(staged);
  const owners = new Map(
    accountsOf(current).flatMap((account) => {
      const same = findSame(account, restored);
      return same ? [[account.id, same.id] as const] : [];
    }),
  );
  const providers = new Set(
    staged.prepare<[], string>('SELECT id FROM ai_providers').pluck().all(),
  );
  const insert = staged.prepare(
    `INSERT INTO secrets (owner_type, owner_id, name, ciphertext, updated_at)
     VALUES (?, ?, ?, ?, ?)`,
  );
  for (const secret of current.prepare<[], StoredSecret>('SELECT * FROM secrets').all()) {
    const { owner_type: type, owner_id: id, name, ciphertext, updated_at: time } = secret;
    const isKept = type === 'app' || (type === 'provider' && providers.has(id));
    const owner = type === 'account' ? owners.get(id) : isKept ? id : undefined;
    if (owner !== undefined) {
      insert.run(type, owner, name.replaceAll(id, owner), ciphertext, time);
    }
  }
}

/**
 * Makes a restored database fit this computer. secrets: from the backup, or
 * null to keep the current ones.
 */
export function adaptToComputer(
  staged: Db,
  current: Db,
  secrets: SecretEntry[] | null,
  cipher: Cipher,
): void {
  staged.transaction(() => {
    staged.prepare('DELETE FROM secrets').run();
    if (secrets) createSecretStore(() => staged, cipher).importAll(secrets);
    else keepSecrets(current, staged);

    const accounts = accountsOf(staged);
    // Browser sessions are not part of a backup.
    staged.prepare("UPDATE accounts SET status = 'logged_out' WHERE auth_mode = 'browser'").run();
    const hasToken = staged.prepare(
      "SELECT 1 FROM secrets WHERE owner_type = 'account' AND owner_id = ? AND name = ?",
    );
    for (const account of accounts.filter(({ authMode }) => authMode === 'api')) {
      if (hasToken.get(account.id, tokenName(account)) === undefined) {
        staged.prepare("UPDATE accounts SET status = 'token_expired' WHERE id = ?").run(account.id);
      }
    }

    // The next start removes the sessions that no account uses any more.
    const used = new Set(accounts.map(({ partition }) => partition));
    const orphan = staged.prepare(
      "INSERT INTO pending_cleanup (kind, target, created_at) VALUES ('partition_dir', ?, ?)",
    );
    staged.prepare("DELETE FROM pending_cleanup WHERE kind = 'partition_dir'").run();
    for (const { partition } of accountsOf(current)) {
      if (partition !== null && !used.has(partition)) {
        orphan.run(partition, new Date().toISOString());
      }
    }
  })();
}
