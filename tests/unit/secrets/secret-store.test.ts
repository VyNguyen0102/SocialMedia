import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import type { Db } from '../../../src/main/db/database';
import { migrate } from '../../../src/main/db/migrate';
import { registerIpcHandlers, type IpcMainLike } from '../../../src/main/ipc/register';
import { createSecretHandlers } from '../../../src/main/secrets/handlers';
import {
  createSecretStore,
  SecretUnreadableError,
  SecureStorageUnavailableError,
  type Cipher,
  type SecretChange,
} from '../../../src/main/secrets/store';
import { createApi, type IpcRendererLike } from '../../../src/preload/api';
import { getIpcErrorCode } from '../../../src/shared/ipc/errors';
import type { SecretEntry } from '../../../src/shared/secrets/types';
import { useTempDb } from '../helpers/temp-db';

const { openDb, tempPath } = useTempDb();

const SECRET = 'sk-test-123456';
const KEY = { ownerType: 'provider', ownerId: 'openai', name: 'api_key' } as const;
const UNAVAILABLE = {
  ok: false,
  error: { code: 'SECURE_STORAGE_UNAVAILABLE', message: 'Secure storage unavailable' },
};

/** XOR + base64: reversible, and its output never contains the input. */
function fakeCipher() {
  const xor = (bytes: Buffer) => Buffer.from(bytes.map((byte) => byte ^ 0x5a));
  return {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: vi.fn((text: string) =>
      Buffer.from(xor(Buffer.from(text, 'utf8')).toString('base64')),
    ),
    decryptString: vi.fn((data: Buffer) =>
      xor(Buffer.from(data.toString(), 'base64')).toString('utf8'),
    ),
  } satisfies Cipher;
}

type Handler = (event: unknown, ...args: unknown[]) => unknown;

function setup(path = tempPath()) {
  let db = openDb(path);
  migrate(db, bundledMigrations);
  const cipher = fakeCipher();
  const store = createSecretStore(() => db, cipher);

  const handlers = new Map<string, Handler>();
  registerIpcHandlers(
    {
      handle: (channel: string, handler: Handler) => handlers.set(channel, handler),
    } as unknown as IpcMainLike,
    createSecretHandlers(store),
  );
  const invoke = (channel: string, ...args: unknown[]) => handlers.get(channel)?.({}, ...args);
  const api = createApi({
    invoke: (channel: string, ...args: unknown[]) => Promise.resolve(invoke(channel, ...args)),
  } as unknown as IpcRendererLike);

  return {
    path,
    cipher,
    store,
    channels: [...handlers.keys()],
    invoke,
    api,
    db: () => db,
    replaceDb: (next: Db) => (db = next),
    rows: () => db.prepare('SELECT * FROM secrets ORDER BY owner_type, owner_id, name').all(),
  };
}

describe('secret store', () => {
  it('TC-1: secrets are encrypted at rest, including the WAL files', () => {
    const t = setup();
    expect(t.cipher.encryptString(SECRET).includes(SECRET)).toBe(false);
    t.store.setSecret('provider', 'openai', 'api_key', SECRET);

    const files = ['', '-wal', '-shm'].map((suffix) => t.path + suffix);
    const expectNoPlaintext = () => {
      for (const file of files.filter(existsSync)) {
        expect(readFileSync(file).includes(SECRET), file).toBe(false);
      }
    };
    expect(existsSync(`${t.path}-wal`)).toBe(true);
    expectNoPlaintext();
    t.db().pragma('wal_checkpoint(TRUNCATE)');
    t.db().close();
    expectNoPlaintext();

    expect(setup(t.path).store.getSecret('provider', 'openai', 'api_key')).toBe(SECRET);
  });

  it('TC-2: IPC set, get and delete never leak plaintext', () => {
    const t = setup();
    const replies: unknown[] = [];
    const call = (channel: string, ...args: unknown[]) => {
      const reply = t.invoke(channel, ...args);
      replies.push(reply);
      return reply;
    };

    expect(call('secrets:set', { ...KEY, value: SECRET })).toEqual({
      ok: true,
      value: { exists: true, masked: '****3456' },
    });
    expect(t.store.getSecret('provider', 'openai', 'api_key')).toBe(SECRET);
    expect(call('secrets:get', KEY)).toEqual({
      ok: true,
      value: { exists: true, masked: '****3456', unreadable: false },
    });

    for (const channel of t.channels) {
      expect(call(channel)).toMatchObject({ ok: false });
      // The secret typed into the wrong field must not come back in the message.
      for (const field of ['ownerType', 'ownerId', 'name']) {
        call(channel, { ...KEY, value: SECRET, ownerType: 'app', [field]: SECRET });
      }
    }
    t.cipher.encryptString.mockImplementationOnce((text) => {
      throw new Error(`cannot encrypt ${text}`);
    });
    expect(call('secrets:set', { ...KEY, value: SECRET })).toEqual(UNAVAILABLE);

    expect(call('secrets:delete', KEY)).toEqual({ ok: true, value: { deleted: true } });
    expect(call('secrets:delete', KEY)).toEqual({ ok: true, value: { deleted: false } });
    expect(call('secrets:get', KEY)).toEqual({
      ok: true,
      value: { exists: false, masked: null, unreadable: false },
    });
    expect(t.rows()).toEqual([]);
    expect(JSON.stringify(replies)).not.toContain(SECRET);
  });

  it('TC-2: error codes reach the renderer through the preload', async () => {
    const { api } = setup();
    const err = await api.secrets.set({ ...KEY, value: ' ' }).catch((e: unknown) => e);
    expect((err as Error).message).toBe('[SECRET_VALUE_EMPTY] Secret value is empty');
    expect(getIpcErrorCode(err)).toBe('SECRET_VALUE_EMPTY');
    await expect(api.secrets.set({ ...KEY, value: SECRET })).resolves.toEqual({
      exists: true,
      masked: '****3456',
    });
  });

  it('TC-3: behaviour when encryption is unavailable', () => {
    const t = setup();
    t.store.setSecret('provider', 'openai', 'api_key', SECRET);
    t.cipher.isEncryptionAvailable.mockReturnValue(false);

    const entry: SecretEntry = { ...KEY, ownerId: 'other', value: 'new-value' };
    const blocked = [
      () => t.store.setSecret(entry.ownerType, entry.ownerId, entry.name, entry.value),
      () => t.store.getSecret('provider', 'openai', 'api_key'),
      () => t.store.exportAll(),
      () => t.store.importAll([entry]),
    ];
    for (const run of blocked) {
      expect(run).toThrow(SecureStorageUnavailableError);
      expect(run).toThrow('Secure storage unavailable');
    }
    expect(t.invoke('secrets:set', entry)).toEqual(UNAVAILABLE);
    expect(t.invoke('secrets:get', KEY)).toEqual(UNAVAILABLE);
    expect(t.rows()).toHaveLength(1);

    expect(t.store.listPlaintextForRedaction()).toEqual([]);
    expect(t.store.hasSecret('provider', 'openai', 'api_key')).toBe(true);
    expect(t.invoke('secrets:delete', KEY)).toEqual({ ok: true, value: { deleted: true } });
    expect(t.rows()).toHaveLength(0);
  });

  it('TC-4: deleteByOwner removes only that owner', () => {
    const { store, rows } = setup();
    for (const name of ['a', 'b', 'c']) store.setSecret('account', 'a1', name, 'value');
    for (const name of ['a', 'b']) store.setSecret('account', 'a2', name, 'value');
    store.setSecret('provider', 'a1', 'a', 'value');
    const listener = vi.fn();
    store.onChange(listener);

    expect(store.deleteByOwner('account', 'a1')).toBe(3);
    expect(rows()).toHaveLength(3);
    expect(store.hasSecret('account', 'a1', 'a')).toBe(false);
    expect(store.hasSecret('provider', 'a1', 'a')).toBe(true);
    expect(listener.mock.calls.map(([change]) => change as SecretChange)).toEqual(
      expect.arrayContaining(
        ['a', 'b', 'c'].map((name) => ({
          ownerType: 'account',
          ownerId: 'a1',
          name,
          action: 'delete',
        })),
      ),
    );
    expect(listener).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['abc', '****'],
    ['abcd', '****'],
    ['abcdefg', '****'],
    ['abcdefgh', '****efgh'],
    ['abcdefghijklmnopqrst', '****qrst'],
  ])('TC-5: %s is masked as %s', (value, masked) => {
    const { invoke } = setup();
    invoke('secrets:set', { ...KEY, value });
    expect(invoke('secrets:get', KEY)).toMatchObject({ value: { masked } });
  });

  it('TC-6: an unreadable secret is reported, not crashed', () => {
    const { cipher, invoke, store } = setup();
    store.setSecret('provider', 'openai', 'api_key', SECRET);
    cipher.decryptString.mockImplementation(() => {
      throw new Error('bad key');
    });

    const read = () => store.getSecret('provider', 'openai', 'api_key');
    expect(read).toThrow(SecretUnreadableError);
    expect(read).toThrow('Secret unreadable, please re-enter');
    expect(invoke('secrets:get', KEY)).toEqual({
      ok: true,
      value: { exists: true, masked: null, unreadable: true },
    });
    expect(store.listPlaintextForRedaction()).toEqual([]);
    expect(store.exportAll()).toEqual({ entries: [], unreadable: [KEY] });
  });

  it('TC-7: saving twice replaces the value', () => {
    const { rows, store } = setup();
    store.setSecret('provider', 'openai', 'api_key', 'first-value-1111');
    store.setSecret('provider', 'openai', 'api_key', 'second-value-2222');
    expect(rows()).toHaveLength(1);
    expect(store.getSecret('provider', 'openai', 'api_key')).toBe('second-value-2222');
  });

  it.each([
    [{ value: '' }, 'SECRET_VALUE_EMPTY'],
    [{ value: '   ' }, 'SECRET_VALUE_EMPTY'],
    [{ ownerType: 'user' }, 'INVALID_SECRET_KEY'],
    [{ ownerId: '' }, 'INVALID_SECRET_KEY'],
    [{ name: 'Bad Name!' }, 'INVALID_SECRET_KEY'],
    [{ ownerType: 'app', ownerId: 'other' }, 'INVALID_SECRET_KEY'],
  ])('TC-8: invalid input %j is rejected', (change, code) => {
    const { invoke, rows, store } = setup();
    store.setSecret('provider', 'openai', 'api_key', SECRET);
    const before = rows();
    const input = { ...KEY, value: 'valid-value', ...change } as SecretEntry;

    expect(invoke('secrets:set', input)).toMatchObject({ ok: false, error: { code } });
    expect(() => store.setSecret(input.ownerType, input.ownerId, input.name, input.value)).toThrow(
      code === 'SECRET_VALUE_EMPTY' ? 'Secret value is empty' : 'Invalid secret key',
    );
    expect(rows()).toEqual(before);
  });

  it('TC-9: IPC surface, change events and export/import round trip', () => {
    const source = setup();
    expect(source.channels.sort()).toEqual(['secrets:delete', 'secrets:get', 'secrets:set']);
    expect(Object.keys(source.api.secrets).sort()).toEqual(['delete', 'get', 'set']);

    const changes = vi.fn();
    const unsubscribe = source.store.onChange(changes);
    source.store.setSecret('account', 'a1', 'token', 'value-one');
    expect(changes.mock.calls).toEqual([
      [{ ownerType: 'account', ownerId: 'a1', name: 'token', action: 'set' }],
    ]);
    unsubscribe();
    source.store.setSecret('account', 'a1', 'proxy.a1', 'value-two');
    source.store.setSecret('app', 'app', 'telegram.bot_token', 'value-three');
    expect(changes).toHaveBeenCalledTimes(1);
    expect(source.store.listPlaintextForRedaction().sort()).toEqual([
      'value-one',
      'value-three',
      'value-two',
    ]);

    const { entries, unreadable } = source.store.exportAll();
    expect(entries).toHaveLength(3);
    expect(unreadable).toEqual([]);

    const target = setup();
    const seen: SecretEntry[] = [];
    target.store.onChange(({ action, ...ref }) => {
      expect(action).toBe('set');
      expect(target.db().inTransaction).toBe(false);
      const value = target.store.getSecret(ref.ownerType, ref.ownerId, ref.name);
      seen.push({ ...ref, value: value ?? 'missing' });
    });
    expect(target.store.importAll(entries)).toBe(3);
    expect(seen).toEqual(entries);
    expect(target.store.exportAll().entries).toEqual(entries);
  });

  it('TC-9: a failed import writes nothing and fires no event', () => {
    const { cipher, rows, store } = setup();
    const listener = vi.fn();
    store.onChange(listener);
    const valid: SecretEntry = { ...KEY, value: 'valid-value' };

    expect(() => store.importAll([valid, { ...valid, name: 'Bad Name!' }])).toThrow(
      'Invalid secret key',
    );
    // The second entry fails inside the transaction, after the first was written.
    cipher.encryptString.mockReturnValueOnce(Buffer.from('x')).mockImplementationOnce(() => {
      throw new Error('keychain locked');
    });
    expect(() => store.importAll([valid, { ...valid, name: 'other' }])).toThrow(
      SecureStorageUnavailableError,
    );
    expect(rows()).toEqual([]);
    expect(listener).not.toHaveBeenCalled();
  });

  it('TC-10: the store follows the database when it is closed and reopened', () => {
    const t = setup();
    t.store.setSecret('provider', 'openai', 'api_key', SECRET);
    t.db().close();
    expect(t.store.listPlaintextForRedaction()).toEqual([]);

    t.replaceDb(openDb(t.path));
    expect(t.store.getSecret('provider', 'openai', 'api_key')).toBe(SECRET);
    t.store.setSecret('provider', 'openai', 'api_key', 'after-reopen');
    expect(t.store.getSecret('provider', 'openai', 'api_key')).toBe('after-reopen');
  });

  it('TC-11: a failing change listener does not break the save or other listeners', () => {
    const { store } = setup();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const second = vi.fn();
    store.onChange(() => {
      throw new Error('listener bug');
    });
    store.onChange(second);
    expect(() => store.setSecret('provider', 'openai', 'api_key', SECRET)).not.toThrow();
    expect(second).toHaveBeenCalledTimes(1);
    logged.mockRestore();
  });
});
