import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { migrate, migrationFromFile } from '../../../src/main/db/migrate';
import type { AccountStatus, Platform } from '../../../src/shared/accounts/types';
import { root } from './launch';

export interface SeedAccount {
  name: string;
  platform?: Platform;
  type?: 'fanpage' | 'personal';
  status?: AccountStatus;
  tags?: string[];
}

/** Creates app.db before the app starts. */
export function seedDatabase(userData: string, seed: (db: Database.Database) => void): void {
  const folder = join(root, 'src/main/db/migrations');
  const db = new Database(join(userData, 'app.db'));
  migrate(
    db,
    readdirSync(folder).map((f) => migrationFromFile(f, readFileSync(join(folder, f), 'utf8'))),
  );
  seed(db);
  db.close();
}

export function seedAccounts(userData: string, accounts: SeedAccount[]): void {
  seedDatabase(userData, (db) => insertAccounts(db, accounts));
}

export function insertAccounts(db: Database.Database, accounts: SeedAccount[]): void {
  for (const [index, account] of accounts.entries()) {
    const { name, platform = 'facebook', type = 'fanpage', status = 'ok', tags = [] } = account;
    const id = randomUUID();
    const personal = type === 'personal';
    db.prepare(
      `INSERT INTO accounts (id, platform, type, auth_mode, name, status, partition, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, '')`,
    ).run(
      ...[id, platform, type, personal ? 'browser' : 'api', name, status],
      ...[personal ? `persist:acct-${id}` : null, String(index).padStart(3, '0')],
    );
    for (const tag of tags) {
      db.prepare("INSERT OR IGNORE INTO tags VALUES (?, ?, ?, '#64748B', '')").run(
        ...[tag, tag, tag.toLowerCase()],
      );
      db.prepare('INSERT INTO account_tags VALUES (?, ?)').run(id, tag);
    }
  }
}
