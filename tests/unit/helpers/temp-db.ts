import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach } from 'vitest';
import { openDatabase, type Db } from '../../../src/main/db/database';

/** Returns helpers for temp databases that are closed and removed after each test. */
export function useTempDb() {
  const dirs: string[] = [];
  const open: Db[] = [];

  afterEach(() => {
    for (const db of open.splice(0)) db.close();
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const tempPath = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'smm-db-'));
    dirs.push(dir);
    return join(dir, 'app.db');
  };
  const openDb = (path = tempPath()): Db => {
    const db = openDatabase(path);
    open.push(db);
    return db;
  };
  return { tempPath, openDb };
}
