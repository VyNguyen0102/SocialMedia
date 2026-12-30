import Database from 'better-sqlite3';

export type Db = Database.Database;

export class DbOpenError extends Error {
  override name = 'DbOpenError';
}

function openErrorReason(err: unknown): string {
  const code = err instanceof Database.SqliteError ? err.code : '';
  if (code === 'SQLITE_NOTADB' || code.startsWith('SQLITE_CORRUPT')) {
    return 'The database file is damaged';
  }
  return `The database could not be opened: ${err instanceof Error ? err.message : String(err)}`;
}

/**
 * Opens (or creates) a database with WAL and foreign keys on. An existing file
 * that cannot be opened is left untouched.
 */
export function openDatabase(path: string): Db {
  let db: Db | undefined;
  try {
    db = new Database(path);
    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    return db;
  } catch (err) {
    db?.close();
    throw new DbOpenError(openErrorReason(err), { cause: err });
  }
}
