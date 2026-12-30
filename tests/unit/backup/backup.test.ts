import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { isSafeEntry, writeZip, type ZipSource } from '../../../src/main/backup/archive';
import { createBackupService } from '../../../src/main/backup/service';
import { openWithRestore } from '../../../src/main/backup/swap';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { openDatabase, type Db } from '../../../src/main/db/database';
import { migrate } from '../../../src/main/db/migrate';
import { createSecretStore, type Cipher } from '../../../src/main/secrets/store';
import { createAccountsRepository } from '../../../src/main/accounts/repository';

const folders: string[] = [];
const databases: Db[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) if (db.open) db.close();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** Each computer has its own key. */
const cipherOf = (key: string): Cipher => ({
  isEncryptionAvailable: () => true,
  encryptString: (text) => Buffer.from(`${key}|${Buffer.from(text).toString('hex')}`),
  decryptString: (data) => {
    const [own, hex = ''] = data.toString().split('|');
    if (own !== key) throw new Error('other key');
    return Buffer.from(hex, 'hex').toString();
  },
});

const open = (path: string): Db => {
  const db = openDatabase(path);
  try {
    migrate(db, bundledMigrations);
  } catch (err) {
    db.close();
    throw err;
  }
  databases.push(db);
  return db;
};

function computer(key: string) {
  const userData = mkdtempSync(join(tmpdir(), 'smm-backup-test-'));
  folders.push(userData);
  let db = open(join(userData, 'app.db'));
  const cipher = cipherOf(key);
  const secrets = createSecretStore(() => db, cipher);
  const accounts = createAccountsRepository(() => db);
  const state = { posting: false };
  const service = createBackupService({
    ...{ userData, secrets, cipher, appVersion: '1.0.0', migrations: bundledMigrations },
    ...{ getDb: () => db, isPosting: () => state.posting },
  });
  const file = (name: string, content: string): void => {
    mkdirSync(dirname(join(userData, name)), { recursive: true });
    writeFileSync(join(userData, name), content);
  };
  const read = (name: string): string => readFileSync(join(userData, name), 'utf8');
  const restart = () => {
    db.close();
    const result = openWithRestore(userData, () => open(join(userData, 'app.db')));
    db = result.db;
    return result.restore;
  };
  const addPage = (externalId: string, token: string | null) => {
    const { id } = accounts.create({
      platform: 'facebook',
      type: 'fanpage',
      name: externalId,
      externalId,
    });
    accounts.setStatus(id, 'ok');
    if (token) secrets.setSecret('account', id, `fb.page.${externalId}`, token);
    return id;
  };
  const target = join(userData, 'out.smmbackup');
  return {
    userData,
    getDb: () => db,
    secrets,
    accounts,
    state,
    service,
    file,
    read,
    restart,
    addPage,
    target,
  };
}

const PASSWORD = 'correct horse';

describe('backup', () => {
  it('AC-1, AC-3: a backup never contains a secret that can be read', async () => {
    const a = computer('a');
    a.addPage('1', 'very-private-token');
    a.file('media/x.jpg', 'image');
    a.file('media/.tmp/part', 'temp');
    await a.service.export(a.target, PASSWORD);
    const bytes = readFileSync(a.target);
    expect(bytes.includes('very-private-token')).toBe(false);
    expect(bytes.includes('.tmp')).toBe(false);
    const info = await a.service.open(a.target);
    expect(info).toMatchObject({ includesSecrets: true, appVersion: '1.0.0' });
    const staged = join(a.userData, '.restore-staging', info.id, 'app.db');
    expect(readFileSync(staged).includes(Buffer.from('very-private-token').toString('hex'))).toBe(
      false,
    );
    await a.service.close();
    expect(existsSync(join(a.userData, '.restore-staging'))).toBe(false);
  });

  it('AC-5, AC-10: restores data and secrets on another computer', async () => {
    const a = computer('a');
    const [page, bare] = [a.addPage('1', 'token-1'), a.addPage('2', null)];
    const person = a.accounts.create({ platform: 'facebook', type: 'personal', name: 'P' });
    a.accounts.setStatus(person.id, 'ok');
    a.file('media/x.jpg', 'image');
    await a.service.export(a.target, PASSWORD);

    const b = computer('b');
    const old = b.accounts.create({ platform: 'facebook', type: 'personal', name: 'Old' });
    b.secrets.setSecret('app', 'app', 'left.over', 'value');
    b.file('media/old.jpg', 'old');
    b.file('assisted-selectors.json', '{}');
    const { id } = await b.service.open(a.target);
    await expect(b.service.restore(id, 'wrong password')).rejects.toMatchObject({
      code: 'WRONG_PASSWORD',
    });
    b.state.posting = true;
    await expect(b.service.restore(id, PASSWORD)).rejects.toMatchObject({
      code: 'POST_PUBLISHING',
    });
    b.state.posting = false;
    await b.service.restore(id, PASSWORD);
    expect(b.accounts.list().map(({ name }) => name)).toEqual(['Old']);

    expect(b.restart()).toEqual({ ok: true });
    expect(b.accounts.list().map(({ id: key, status }) => [key, status])).toEqual([
      [page, 'ok'],
      [bare, 'token_expired'],
      [person.id, 'logged_out'],
    ]);
    expect(b.secrets.exportAll()).toEqual({
      entries: [{ ownerType: 'account', ownerId: page, name: 'fb.page.1', value: 'token-1' }],
      unreadable: [],
    });
    expect(b.read('media/x.jpg')).toBe('image');
    expect(existsSync(join(b.userData, 'media/old.jpg'))).toBe(false);
    expect(existsSync(join(b.userData, 'assisted-selectors.json'))).toBe(false);
    expect(b.getDb().prepare('SELECT target FROM pending_cleanup').pluck().all()).toEqual([
      old.partition,
    ]);
    const [auto = ''] = readdirSync(join(b.userData, 'backups'));
    expect(b.read(`backups/${auto}/media/old.jpg`)).toBe('old');
    expect(existsSync(join(b.userData, 'restore.json'))).toBe(false);
    expect(existsSync(join(b.userData, '.restore-staging'))).toBe(false);
  });

  it('AC-11: without secrets in the backup, keeps those that still belong to something', async () => {
    const a = computer('a');
    const [same, other] = [a.addPage('1', null), a.addPage('2', null)];
    const person = a.accounts.create({ platform: 'facebook', type: 'personal', name: 'P' });
    a.getDb()
      .prepare(
        "INSERT INTO ai_providers (id, kind, type, name, base_url, model, options, created_at, updated_at) VALUES ('p1', 'llm', 'x', 'x', '', '', '{}', '', '')",
      )
      .run();
    await a.service.export(a.target, null);

    const b = computer('b');
    const current = b.addPage('1', 'mine');
    b.addPage('3', 'gone');
    const profile = b.accounts.create({ platform: 'facebook', type: 'personal', name: 'P' });
    b.getDb()
      .prepare('UPDATE accounts SET partition = ? WHERE id = ?')
      .run(person.partition, profile.id);
    b.secrets.setSecret('account', profile.id, `proxy.${profile.id}`, 'proxy-password');
    b.secrets.setSecret('account', current, `fb.page.9`, 'odd');
    b.secrets.setSecret('app', 'app', 'telegram.token', 'bot');
    b.secrets.setSecret('provider', 'p1', 'ai-provider.p1', 'key');
    b.secrets.setSecret('provider', 'p2', 'ai-provider.p2', 'gone');
    const { id } = await b.service.open(a.target);
    await b.service.restore(id, null);
    expect(b.restart()).toEqual({ ok: true });
    const kept = b.secrets
      .exportAll()
      .entries.map(({ ownerId, name, value }) => [ownerId, name, value]);
    expect(kept).toHaveLength(5);
    expect(kept).toEqual(
      expect.arrayContaining([
        [same, 'fb.page.1', 'mine'],
        [person.id, `proxy.${person.id}`, 'proxy-password'],
        ['app', 'telegram.token', 'bot'],
        ['p1', 'ai-provider.p1', 'key'],
      ]),
    );
    expect(b.accounts.get(other).status).toBe('token_expired');
    expect(b.accounts.get(same).status).toBe('ok');
  });

  it('puts the old data back if the restored database does not open', async () => {
    const a = computer('a');
    a.addPage('1', 'token');
    a.file('media/x.jpg', 'image');
    await a.service.export(a.target, null);
    const { id } = await a.service.open(a.target);
    a.file('media/later.jpg', 'later');
    await a.service.restore(id, null);
    writeFileSync(join(a.userData, '.restore-staging', id, 'app.db'), 'broken'.repeat(100));
    expect(a.restart()).toMatchObject({ ok: false });
    expect(a.accounts.list()).toHaveLength(1);
    expect(a.read('media/later.jpg')).toBe('later');
    expect(a.restart()).toBeNull();
  });

  it('puts the old data back after a crash in the middle', async () => {
    const a = computer('a');
    a.addPage('1', 'token');
    a.file('media/x.jpg', 'old');
    a.getDb().close();
    const backup = join(a.userData, 'backups', 'auto-1');
    mkdirSync(backup, { recursive: true });
    // The media folder was replaced, the database was not touched yet.
    a.file('backups/auto-1/media/x.jpg', 'old');
    a.file('media/x.jpg', 'new');
    a.file('assisted-selectors.json', 'new');
    a.file(
      'restore.json',
      JSON.stringify({ state: 'replacing', staged: '', backup, had: ['app.db', 'media'] }),
    );
    expect(a.restart()).toMatchObject({ ok: false });
    expect(a.read('media/x.jpg')).toBe('old');
    expect(existsSync(join(a.userData, 'assisted-selectors.json'))).toBe(false);
    expect(a.accounts.list()).toHaveLength(1);
  });

  it.each([
    ['media/../../evil', false],
    ['/etc/evil', false],
    ['media\\evil', false],
    ['C:/evil', false],
    ['media/.tmp/x', false],
    ['evil.txt', false],
    ['media//x', false],
    ['media/thumbs/a.webp', true],
    ['db.sqlite', true],
  ])('AC-9: %s is safe: %s', (name, safe) => {
    expect(isSafeEntry(name)).toBe(safe);
  });

  it('AC-7, AC-9: refuses files that are not a usable backup', async () => {
    const a = computer('a');
    const code = async (sources: ZipSource[] | string): Promise<string> => {
      const path = join(a.userData, 'test.zip');
      if (typeof sources === 'string') writeFileSync(path, sources);
      else await writeZip(path, sources);
      const err: unknown = await a.service.open(path).catch((reason: unknown) => reason);
      return (err as { code: string }).code;
    };
    const text = (name: string, value: unknown): ZipSource => ({
      ...{ name, from: Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)) },
    });
    const manifest = {
      ...{ format_version: 1, app_version: '1', schema_version: 1, created_at: '' },
      ...{ includes_secrets: false, file_count: 1 },
    };
    const db = text('db.sqlite', 'no database');
    expect(await code('hello')).toBe('NOT_A_BACKUP');
    expect(await code([db])).toBe('NOT_A_BACKUP');
    expect(await code([db, text('evil.txt', 'x')])).toBe('BACKUP_UNSAFE');
    expect(await code([db, text('DB.sqlite', 'x')])).toBe('BACKUP_UNSAFE');
    expect(await code([db, text('manifest.json', '{')])).toBe('BACKUP_DAMAGED');
    expect(await code([db, text('manifest.json', manifest)])).toBe('BACKUP_DAMAGED');
    expect(await code([db, text('manifest.json', { ...manifest, file_count: 2 })])).toBe(
      'BACKUP_DAMAGED',
    );
    expect(await code([db, text('manifest.json', { ...manifest, format_version: 2 })])).toBe(
      'BACKUP_TOO_NEW',
    );
    a.getDb().prepare("INSERT INTO schema_migrations VALUES (999, 'x', '')").run();
    await a.service.export(a.target, null);
    await expect(a.service.open(a.target)).rejects.toMatchObject({ code: 'BACKUP_TOO_NEW' });
    expect(existsSync(join(a.userData, '.restore-staging'))).toBe(false);
  });
});
