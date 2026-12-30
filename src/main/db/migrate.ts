import type { Db } from './database';

export interface Migration {
  /** Integer prefix of the file name. */
  version: number;
  /** File name without the .sql extension, for example '001_init'. */
  name: string;
  sql: string;
}

export class MigrationError extends Error {
  override name = 'MigrationError';
}

/** The database was written by a newer app version. */
export class SchemaTooNewError extends Error {
  override name = 'SchemaTooNewError';

  constructor(readonly versions: number[]) {
    super(`The database was created by a newer app version (unknown: ${versions.join(', ')})`);
  }
}

const NAME_PATTERN = /^\d{3}_[a-z0-9_]+$/;

export function migrationFromFile(fileName: string, sql: string): Migration {
  const name = fileName.replace(/\.sql$/, '');
  return { version: Number.parseInt(name, 10), name, sql };
}

function assertValidList(migrations: Migration[]): void {
  const seen = new Map<number, string>();
  for (const { version, name } of migrations) {
    if (!NAME_PATTERN.test(name) || version !== Number.parseInt(name, 10)) {
      throw new MigrationError(`Invalid migration file name: ${name}.sql`);
    }
    const other = seen.get(version);
    if (other !== undefined) {
      throw new MigrationError(`Duplicate migration version: ${other}.sql and ${name}.sql`);
    }
    seen.set(version, name);
  }
}

function applyOne(db: Db, { version, name, sql }: Migration): void {
  try {
    db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, name, applied_at) VALUES (?, ?, ?)').run(
        version,
        name,
        new Date().toISOString(),
      );
      const [violation] = db.pragma('foreign_key_check') as { table: string }[];
      if (violation) {
        throw new Error(`foreign key violation in table ${violation.table}`);
      }
    })();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    throw new MigrationError(`Migration ${name}.sql failed: ${reason}`, { cause: err });
  }
}

/** Applies pending migrations in numeric order, each in its own transaction. */
export function migrate(db: Db, migrations: Migration[]): void {
  assertValidList(migrations);
  if (db.inTransaction) {
    throw new MigrationError('migrate() cannot run inside a transaction');
  }

  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )`,
  );
  const applied = new Set(
    db.prepare<[], number>('SELECT version FROM schema_migrations ORDER BY version').pluck().all(),
  );
  const known = new Set(migrations.map((m) => m.version));
  const unknown = [...applied].filter((version) => !known.has(version));
  if (unknown.length > 0) throw new SchemaTooNewError(unknown);

  const pending = migrations
    .filter((m) => !applied.has(m.version))
    .sort((a, b) => a.version - b.version);

  // Rebuilding a parent table (DROP TABLE) with foreign keys on would cascade to
  // its child rows. The pragma is a no-op inside a transaction, so it is switched
  // here; applyOne() runs foreign_key_check before each commit instead.
  db.pragma('foreign_keys = OFF');
  try {
    for (const migration of pending) applyOne(db, migration);
  } finally {
    db.pragma('foreign_keys = ON');
  }
}
