import { describe, expect, it, vi } from 'vitest';
import {
  createAccountDeletion,
  type AccountDeleteHook,
  type PartitionCleaner,
} from '../../../src/main/accounts/deletion';
import { createAccountsRepository } from '../../../src/main/accounts/repository';
import { createTagsRepository } from '../../../src/main/accounts/tags-repository';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createSecretStore } from '../../../src/main/secrets/store';
import { ACCOUNT_NOTE_MAX } from '../../../src/shared/accounts/types';
import { matchesFilter, normalizeForSearch } from '../../../src/shared/accounts/search';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();

function setup() {
  const db = openDb();
  migrate(db, bundledMigrations);
  const getDb = () => db;
  const accounts = createAccountsRepository(getDb);
  const tags = createTagsRepository(getDb);
  const secrets = createSecretStore(getDb, {
    isEncryptionAvailable: () => true,
    encryptString: (text) => Buffer.from(text).reverse(),
    decryptString: (data) => Buffer.from(data).reverse().toString(),
  });
  const partitions = {
    clear: vi.fn<PartitionCleaner['clear']>(() => Promise.resolve()),
    removeFolder: vi.fn<PartitionCleaner['removeFolder']>(() => Promise.resolve()),
  };
  const logError = vi.fn();
  const removeAvatar = vi.fn(() => Promise.resolve());
  const deletion = createAccountDeletion({
    getDb,
    accounts,
    secrets,
    partitions,
    removeAvatar,
    logError,
  });
  const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();

  const addPersonal = (name = 'Lan') =>
    accounts.create({ platform: 'facebook', type: 'personal', name });
  const addPage = (externalId = '123', name = 'Shop') =>
    accounts.upsert({ platform: 'facebook', type: 'fanpage', externalId, name, status: 'ok' });
  return {
    ...{ db, accounts, tags, secrets, partitions, logError, removeAvatar, deletion, count },
    ...{ addPersonal, addPage },
  };
}

describe('accounts', () => {
  it('TC-16: new accounts get the right defaults', () => {
    const { accounts, addPersonal } = setup();
    const page = accounts.create({ platform: 'facebook', type: 'fanpage', name: ' Shop ' });
    expect(page).toMatchObject({ name: 'Shop', status: 'unknown', authMode: 'api' });
    expect(page.partition).toBeNull();
    const personal = addPersonal();
    expect(personal).toMatchObject({
      status: 'logged_out',
      authMode: 'browser',
      externalId: null,
      lastCheckError: null,
    });
    expect(personal.partition).toMatch(
      /^persist:acct-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(accounts.create({ platform: 'threads', type: 'profile', name: 'T' }).authMode).toBe(
      'api',
    );
  });

  it('TC-17: upsert keeps the id and tags of a connected page', () => {
    const { accounts, addPage, addPersonal, count, db, tags } = setup();
    const page = addPage('123', 'Old');
    accounts.setTag(page.id, tags.create({ name: 'Food' }).id, true);
    accounts.setStatus(page.id, 'token_expired');

    const again = addPage('123', 'New');
    expect(again).toMatchObject({ id: page.id, name: 'New', status: 'ok' });
    expect(accounts.tagLinks().get(page.id)).toHaveLength(1);
    expect(count('accounts')).toBe(1);
    expect(() =>
      db.exec(`INSERT INTO accounts (id, platform, type, auth_mode, external_id, name, status, created_at, updated_at)
               VALUES ('x', 'facebook', 'fanpage', 'api', '123', 'x', 'ok', '', '')`),
    ).toThrow('UNIQUE');

    // Personal profiles may share a user; the page shows a warning.
    for (const profile of [addPersonal('A'), addPersonal('B')]) {
      accounts.setExternalId(profile.id, '1000');
    }
    expect(count('accounts')).toBe(3);
  });

  it.each(['', '   ', 'x'.repeat(101)])('rejects the account name %j', (name) => {
    const { addPersonal, count } = setup();
    expect(() => addPersonal(name)).toThrow('1 to 100 characters');
    expect(count('accounts')).toBe(0);
  });

  it('every account has a note, which reconnecting keeps', () => {
    const { accounts, addPage, addPersonal } = setup();
    const page = addPage();
    const other = addPersonal();
    expect(page.note).toBe('');
    accounts.setNote(page.id, '<b>Client A</b>');
    expect(addPage('123', 'New').note).toBe('<b>Client A</b>');
    expect(accounts.get(other.id).note).toBe('');

    expect(() => accounts.setNote(page.id, 'x'.repeat(ACCOUNT_NOTE_MAX + 1))).toThrow('too long');
    expect(() => accounts.setNote('missing', 'x')).toThrow('Account not found');
    expect(accounts.get(page.id).note).toBe('<b>Client A</b>');
    accounts.setNote(page.id, '');
    expect(accounts.get(page.id).note).toBe('');
  });

  it('TC-18: search ignores case, accents and spaces, and has no wildcards', () => {
    expect(['Cà Phê Sữa', 'Đồ Ăn Ngon', 'My Shop'].map(normalizeForSearch)).toEqual([
      'caphesua',
      'doanngon',
      'myshop',
    ]);
    const find = (query: string, name: string) => matchesFilter({ name, tagIds: [] }, query, []);
    expect(find('50%_off', '50%_off sale')).toBe(true);
    expect(find('50%_off', '50x off')).toBe(false);
  });

  it('tags combine with OR, and with the search text with AND', () => {
    const account = { name: 'My Shop', tagIds: ['a'] };
    expect(matchesFilter(account, '', ['a', 'b'])).toBe(true);
    expect(matchesFilter(account, '', ['b'])).toBe(false);
    expect(matchesFilter(account, 'other', ['a'])).toBe(false);
  });
});

describe('tags', () => {
  it('TC-4: deleting a tag keeps its accounts', () => {
    const { accounts, addPersonal, count, tags } = setup();
    const tag = tags.create({ name: 'Food' });
    for (const account of [addPersonal(), addPersonal()]) accounts.setTag(account.id, tag.id, true);
    tags.delete(tag.id);
    expect([count('tags'), count('account_tags'), count('accounts')]).toEqual([0, 0, 2]);
  });

  it('TC-8: names are trimmed, limited and unique', () => {
    const { tags } = setup();
    const food = tags.create({ name: 'Food' });
    const drinks = tags.create({ name: 'Cà phê' });
    const before = tags.list();
    expect(() => tags.create({ name: ' food ' })).toThrow('A tag with this name already exists');
    expect(() => tags.create({ name: 'cà phê'.normalize('NFD') })).toThrow('already exists');
    expect(() => tags.create({ name: ' ' })).toThrow('Tag name is required');
    expect(() => tags.create({ name: 'x'.repeat(31) })).toThrow('Max 30 characters');
    expect(() => tags.update({ ...drinks, name: 'FOOD' })).toThrow('already exists');
    expect(tags.list()).toEqual(before);
    expect(tags.update({ ...food, name: 'FOOD' }).name).toBe('FOOD');
    expect(tags.create({ name: '  Travel  ' }).name).toBe('Travel');
  });

  it('TC-10: colors come from the palette', () => {
    const { tags } = setup();
    const tag = tags.create({ name: 'X' });
    expect(tag.color).toBe('#64748B');
    expect(() => tags.update({ ...tag, color: '#123456' })).toThrow('palette');
    expect(tags.list()).toEqual([tag]);
  });
});

describe('deleting an account', () => {
  it('TC-5: removes the profile, its secrets, tags and browser data', async () => {
    const t = setup();
    const account = t.addPersonal();
    t.accounts.setTag(account.id, t.tags.create({ name: 'Food' }).id, true);
    t.secrets.setSecret('account', account.id, 'proxy', 'value');
    const beforeDelete = vi.fn(() => expect(t.count('accounts')).toBe(1));
    t.deletion.addHook({ beforeDelete });

    expect(await t.deletion.deleteAccount(account.id)).toEqual({ deleted: true });
    expect(beforeDelete).toHaveBeenCalledTimes(1);
    expect(t.partitions.clear.mock.calls).toEqual([[account.partition]]);
    for (const table of ['accounts', 'account_tags', 'secrets']) {
      expect(t.count(table), table).toBe(0);
    }
    expect(t.count('tags')).toBe(1);

    // Chromium can create the folder again on quit, so the next start removes it once more.
    await t.deletion.retryPendingCleanup();
    expect(t.partitions.removeFolder.mock.calls).toEqual([[account.partition]]);
    expect(t.count('pending_cleanup')).toBe(0);
  });

  it('TC-12: a fanpage loses its token and avatar; no browser data is touched', async () => {
    const t = setup();
    const page = t.addPage();
    t.accounts.setAvatarPath(page.id, `avatars/${page.id}.jpg`);
    t.secrets.setSecret('account', page.id, 'fb.page.123', 'token');
    await t.deletion.deleteAccount(page.id);
    expect([t.count('accounts'), t.count('secrets')]).toEqual([0, 0]);
    expect(t.removeAvatar).toHaveBeenCalledWith(`avatars/${page.id}.jpg`);
    expect(t.partitions.clear).not.toHaveBeenCalled();
  });

  it('TC-13: scheduled posts block the deletion', async () => {
    const t = setup();
    const account = t.addPersonal();
    const hook = { check: () => 2, beforeDelete: vi.fn(), onDelete: vi.fn() };
    t.deletion.addHook(hook);
    t.deletion.addHook({ check: () => 1 });
    expect(await t.deletion.deleteAccount(account.id)).toEqual({ deleted: false, blocking: 3 });
    expect(hook.beforeDelete).not.toHaveBeenCalled();
    expect(hook.onDelete).not.toHaveBeenCalled();
    expect(t.count('accounts')).toBe(1);
  });

  it('TC-14: hooks run in the transaction and can cancel it', async () => {
    const t = setup();
    const account = t.addPersonal();
    t.secrets.setSecret('account', account.id, 'proxy', 'value');
    const onDelete = vi.fn<NonNullable<AccountDeleteHook['onDelete']>>(() => {
      expect(t.db.inTransaction).toBe(true);
      throw new Error('hook failed');
    });
    t.deletion.addHook({ onDelete });
    await expect(t.deletion.deleteAccount(account.id)).rejects.toThrow('hook failed');
    expect(onDelete).toHaveBeenCalledWith(account);
    expect([t.count('accounts'), t.count('secrets'), t.count('pending_cleanup')]).toEqual([
      1, 1, 0,
    ]);
    expect(t.partitions.clear).not.toHaveBeenCalled();
  });

  it('TC-15: a locked folder is removed on the next start', async () => {
    const t = setup();
    const account = t.addPersonal();
    t.partitions.clear.mockRejectedValueOnce(new Error('EBUSY'));
    expect(await t.deletion.deleteAccount(account.id)).toEqual({ deleted: true });
    expect(t.count('accounts')).toBe(0);
    expect(t.logError).toHaveBeenCalledWith(expect.stringContaining(account.partition ?? '?'));
    expect(t.db.prepare('SELECT target, attempts FROM pending_cleanup').all()).toEqual([
      { target: account.partition, attempts: 1 },
    ]);

    await t.deletion.retryPendingCleanup();
    expect(t.partitions.removeFolder.mock.calls).toEqual([[account.partition]]);
    expect(t.count('pending_cleanup')).toBe(0);
  });
});
