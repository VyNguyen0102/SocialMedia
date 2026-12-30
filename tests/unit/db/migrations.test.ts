import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DbOpenError, openDatabase, type Db } from '../../../src/main/db/database';
import { migrate, migrationFromFile, SchemaTooNewError } from '../../../src/main/db/migrate';
import { useTempDb } from '../helpers/temp-db';

const { openDb, tempPath } = useTempDb();

const m = (name: string, sql: string) => migrationFromFile(`${name}.sql`, sql);

function records(db: Db): [number, string][] {
  return db
    .prepare<[], { version: number; name: string }>(
      'SELECT version, name FROM schema_migrations ORDER BY rowid',
    )
    .all()
    .map((r) => [r.version, r.name]);
}

function tables(db: Db): string[] {
  return db
    .prepare<[], string>("SELECT name FROM sqlite_master WHERE type = 'table'")
    .pluck()
    .all();
}

const foreignKeys = (db: Db) => db.pragma('foreign_keys', { simple: true });

const A = m('001_a', 'CREATE TABLE a (id INTEGER PRIMARY KEY, note TEXT);');
const B = m('002_b', 'CREATE TABLE b (id INTEGER PRIMARY KEY);');
const C = m('003_c', 'CREATE TABLE c3 (id INTEGER PRIMARY KEY);');
const PARENT = m(
  '001_parent',
  `CREATE TABLE p (id INTEGER PRIMARY KEY, name TEXT CHECK (length(name) < 10));
   CREATE TABLE c (id INTEGER PRIMARY KEY, p_id INTEGER REFERENCES p(id) ON DELETE CASCADE);
   CREATE TABLE n (id INTEGER PRIMARY KEY, p_id INTEGER REFERENCES p(id) ON DELETE SET NULL);`,
);

describe('migrate', () => {
  it('TC-1: applies migrations in numeric order with exact records', () => {
    const db = openDb();
    migrate(db, [
      m('010_c', 'INSERT INTO log (v) VALUES (10);'),
      m('001_a', 'CREATE TABLE log (v INTEGER); INSERT INTO log (v) VALUES (1);'),
      m('002_b', 'INSERT INTO log (v) VALUES (2);'),
    ]);
    expect(records(db)).toEqual([
      [1, '001_a'],
      [2, '002_b'],
      [10, '010_c'],
    ]);
    expect(db.prepare('SELECT v FROM log ORDER BY rowid').pluck().all()).toEqual([1, 2, 10]);
  });

  it('TC-2: a second run applies nothing', () => {
    const db = openDb();
    const list = [
      m('001_a', 'CREATE TABLE t (v INTEGER);'),
      m('002_b', 'INSERT INTO t VALUES (1);'),
    ];
    migrate(db, list);
    migrate(db, list);
    expect(db.prepare('SELECT COUNT(*) FROM t').pluck().get()).toBe(1);
    expect(records(db)).toHaveLength(2);
  });

  it('TC-3: a broken migration rolls back only itself', () => {
    const db = openDb();
    const broken = m('003_broken', 'CREATE TABLE c3 (id INTEGER); NOT VALID SQL;');
    expect(() => migrate(db, [A, B, broken])).toThrow('003_broken.sql');
    expect(tables(db)).toEqual(expect.arrayContaining(['a', 'b']));
    expect(tables(db)).not.toContain('c3');
    expect(records(db)).toHaveLength(2);
    expect(foreignKeys(db)).toBe(1);
  });

  it('TC-5: openDatabase enables WAL and foreign keys', () => {
    const db = openDb();
    expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
    expect(foreignKeys(db)).toBe(1);
  });

  it('TC-6: an upgrade applies only the new migration and keeps data', () => {
    const db = openDb();
    migrate(db, [A, B]);
    db.exec("INSERT INTO a VALUES (7, 'mine')");
    migrate(db, [A, B, C]);
    expect(records(db)).toEqual([
      [1, '001_a'],
      [2, '002_b'],
      [3, '003_c'],
    ]);
    expect(db.prepare('SELECT * FROM a').all()).toEqual([{ id: 7, note: 'mine' }]);
    expect(tables(db)).toContain('c3');
  });

  it('TC-7: an unknown applied version is refused without changes', () => {
    const db = openDb();
    migrate(db, [A, B, C]);
    const snapshot = () => [
      db.prepare('SELECT * FROM sqlite_master').all(),
      db.prepare('SELECT * FROM schema_migrations').all(),
    ];
    const before = snapshot();
    const run = () => migrate(db, [A, B]);
    expect(run).toThrow(SchemaTooNewError);
    expect(run).toThrow(/\b3\b/);
    expect(snapshot()).toEqual(before);
  });

  it('TC-8: a corrupt file is reported and left untouched', () => {
    const path = tempPath();
    writeFileSync(path, randomBytes(4096));
    const hash = () => createHash('sha256').update(readFileSync(path)).digest('hex');
    const before = hash();
    const run = () => openDatabase(path);
    expect(run).toThrow(DbOpenError);
    expect(run).toThrow('database file is damaged');
    expect(hash()).toBe(before);
  });

  it.each([
    ['a bad name', [m('abc', 'SELECT 1;')], 'abc.sql'],
    ['a duplicate version', [m('002_x', 'SELECT 1;'), m('002_y', 'SELECT 1;')], '002_y.sql'],
  ])('TC-9: %s is rejected before anything is created', (_label, list, fileName) => {
    const db = openDb();
    expect(() => migrate(db, list)).toThrow(fileName);
    expect(db.prepare('SELECT * FROM sqlite_master').all()).toEqual([]);
  });

  it('TC-20: rebuilding a parent table keeps its child rows', () => {
    const db = openDb();
    migrate(db, [PARENT]);
    db.exec(`INSERT INTO p VALUES (1, 'one'), (2, 'two');
             INSERT INTO c VALUES (1, 1), (2, 1), (3, 2);
             INSERT INTO n VALUES (1, 1), (2, 2);`);
    const rows = () => ['p', 'c', 'n'].map((t) => db.prepare(`SELECT * FROM ${t}`).all());
    const before = rows();
    const rebuild = m(
      '002_rebuild_parent',
      `CREATE TABLE p_new (id INTEGER PRIMARY KEY, name TEXT);
       INSERT INTO p_new SELECT * FROM p;
       DROP TABLE p;
       ALTER TABLE p_new RENAME TO p;`,
    );

    expect(() => db.transaction(() => migrate(db, [PARENT, rebuild]))()).toThrow('transaction');
    expect(records(db)).toHaveLength(1);

    migrate(db, [PARENT, rebuild]);
    expect(rows()).toEqual(before);
    expect(
      db.prepare("SELECT sql FROM sqlite_master WHERE name = 'p'").pluck().get(),
    ).not.toContain('CHECK');
    expect(records(db)).toHaveLength(2);
    expect(foreignKeys(db)).toBe(1);
  });

  it('TC-21: a migration that leaves a foreign key violation is rolled back', () => {
    const db = openDb();
    migrate(db, [PARENT]);
    const orphan = m(
      '002_orphan',
      'CREATE TABLE extra (id INTEGER); INSERT INTO c VALUES (1, 999);',
    );
    expect(() => migrate(db, [PARENT, orphan])).toThrow(/002_orphan\.sql.*table c$/);
    expect(tables(db)).not.toContain('extra');
    expect(db.prepare('SELECT * FROM c').all()).toEqual([]);
    expect(records(db)).toEqual([[1, '001_parent']]);
    expect(foreignKeys(db)).toBe(1);
  });
});
