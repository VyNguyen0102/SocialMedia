import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();
const folder = resolve(__dirname, '../../../src/main/db/migrations');

it('TC-13: the bundled list matches the source folder and applies', () => {
  const files = readdirSync(folder).sort();
  expect(bundledMigrations.map((m) => `${m.name}.sql`).sort()).toEqual(files);
  for (const file of files) {
    expect(file).toMatch(/^\d{3}_[a-z0-9_]+\.sql$/);
    expect(readFileSync(join(folder, file), 'utf8')).not.toMatch(
      /schema_migrations|PRAGMA\s+foreign_keys/i,
    );
  }

  const db = openDb();
  migrate(db, bundledMigrations);
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all();
  expect(tables).toEqual(expect.arrayContaining(['schema_migrations', 'settings']));
});
