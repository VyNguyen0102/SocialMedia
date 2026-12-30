import type { SafeStorage } from 'electron';
import {
  APP_SECRET_OWNER_ID,
  type SecretEntry,
  type SecretOwnerType,
  type SecretRef,
} from '../../shared/secrets/types';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';

/** The subset of Electron safeStorage the store needs. Lets tests pass a fake. */
export type Cipher = Pick<SafeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'>;

export class SecureStorageUnavailableError extends CodedError {
  override name = 'SecureStorageUnavailableError';

  constructor() {
    super('SECURE_STORAGE_UNAVAILABLE', 'Secure storage unavailable');
  }
}

export class SecretUnreadableError extends CodedError {
  override name = 'SecretUnreadableError';

  constructor() {
    super('SECRET_UNREADABLE', 'Secret unreadable, please re-enter');
  }
}

/** Never carries the value. */
export interface SecretChange extends SecretRef {
  action: 'set' | 'delete';
}

export interface SecretExport {
  entries: SecretEntry[];
  unreadable: SecretRef[];
}

/** Main process only. The renderer gets the narrower channels in handlers.ts. */
export interface SecretStore {
  setSecret(ownerType: SecretOwnerType, ownerId: string, name: string, value: string): void;
  /** Throws SecretUnreadableError if the stored value cannot be decrypted. */
  getSecret(ownerType: SecretOwnerType, ownerId: string, name: string): string | null;
  hasSecret(ownerType: SecretOwnerType, ownerId: string, name: string): boolean;
  deleteSecret(ownerType: SecretOwnerType, ownerId: string, name: string): boolean;
  /** Returns the number of removed secrets. */
  deleteByOwner(ownerType: SecretOwnerType, ownerId: string): number;
  /** All readable values, for log redaction. Never throws. */
  listPlaintextForRedaction(): string[];
  /** Listeners run after the change is committed. Returns the unsubscribe function. */
  onChange(listener: (change: SecretChange) => void): () => void;
  exportAll(): SecretExport;
  /** Writes all entries or none. Returns the number of written entries. */
  importAll(entries: SecretEntry[]): number;
}

interface SecretRow extends SecretRef {
  ciphertext: Buffer;
}

const OWNER_TYPES: readonly unknown[] = ['account', 'provider', 'app'] satisfies SecretOwnerType[];
const NAME_PATTERN = /^[a-z0-9_.-]{1,64}$/;
const WHERE_KEY = 'WHERE owner_type = ? AND owner_id = ? AND name = ?';

// The messages never repeat the input: a caller may have mixed up its fields.
function invalidKey(reason: string): CodedError {
  return new CodedError('INVALID_SECRET_KEY', `Invalid secret key: ${reason}`);
}

function assertOwner(ownerType: unknown, ownerId: unknown): void {
  if (!OWNER_TYPES.includes(ownerType)) throw invalidKey('unknown owner type');
  if (typeof ownerId !== 'string' || ownerId.trim() === '') throw invalidKey('owner id is empty');
  if (ownerType === 'app' && ownerId !== APP_SECRET_OWNER_ID) {
    throw invalidKey(`owner id of app secrets must be '${APP_SECRET_OWNER_ID}'`);
  }
}

function assertKey(ownerType: unknown, ownerId: unknown, name: unknown): void {
  assertOwner(ownerType, ownerId);
  if (typeof name !== 'string' || !NAME_PATTERN.test(name)) {
    throw invalidKey(`name must match ${NAME_PATTERN.source}`);
  }
}

function assertValue(value: unknown): void {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new CodedError('SECRET_VALUE_EMPTY', 'Secret value is empty');
  }
}

/**
 * Create it only after app 'ready': safeStorage does not work earlier on macOS.
 * getDb is called for every operation, because restoring a backup closes and
 * reopens the database.
 */
export function createSecretStore(getDb: () => Db, cipher: Cipher): SecretStore {
  const listeners = new Set<(change: SecretChange) => void>();

  const emit = (change: SecretChange): void => {
    for (const listener of listeners) {
      try {
        listener(change);
      } catch (err) {
        console.error('Secret change listener failed:', err);
      }
    }
  };

  const assertAvailable = (): void => {
    if (!cipher.isEncryptionAvailable()) throw new SecureStorageUnavailableError();
  };

  const encrypt = (value: string): Buffer => {
    try {
      return cipher.encryptString(value);
    } catch {
      throw new SecureStorageUnavailableError();
    }
  };

  const decrypt = (ciphertext: Buffer): string => {
    try {
      return cipher.decryptString(ciphertext);
    } catch {
      throw new SecretUnreadableError();
    }
  };

  const upsert = ({ ownerType, ownerId, name, value }: SecretEntry): void => {
    getDb()
      .prepare(
        `INSERT INTO secrets (owner_type, owner_id, name, ciphertext, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (owner_type, owner_id, name)
         DO UPDATE SET ciphertext = excluded.ciphertext, updated_at = excluded.updated_at`,
      )
      .run(ownerType, ownerId, name, encrypt(value), new Date().toISOString());
  };

  /** Decrypts every row. The caller checks that encryption is available. */
  const readAll = (): SecretExport => {
    const rows = getDb()
      .prepare<[], SecretRow>(
        `SELECT owner_type AS ownerType, owner_id AS ownerId, name, ciphertext
         FROM secrets ORDER BY owner_type, owner_id, name`,
      )
      .all();
    const result: SecretExport = { entries: [], unreadable: [] };
    for (const { ciphertext, ...ref } of rows) {
      try {
        result.entries.push({ ...ref, value: decrypt(ciphertext) });
      } catch {
        result.unreadable.push(ref);
      }
    }
    return result;
  };

  return {
    setSecret(ownerType, ownerId, name, value) {
      assertKey(ownerType, ownerId, name);
      assertValue(value);
      assertAvailable();
      upsert({ ownerType, ownerId, name, value });
      emit({ ownerType, ownerId, name, action: 'set' });
    },

    getSecret(ownerType, ownerId, name) {
      assertKey(ownerType, ownerId, name);
      assertAvailable();
      const ciphertext = getDb()
        .prepare<[string, string, string], Buffer>(`SELECT ciphertext FROM secrets ${WHERE_KEY}`)
        .pluck()
        .get(ownerType, ownerId, name);
      return ciphertext === undefined ? null : decrypt(ciphertext);
    },

    hasSecret(ownerType, ownerId, name) {
      assertKey(ownerType, ownerId, name);
      const row = getDb()
        .prepare(`SELECT 1 FROM secrets ${WHERE_KEY}`)
        .get(ownerType, ownerId, name);
      return row !== undefined;
    },

    deleteSecret(ownerType, ownerId, name) {
      assertKey(ownerType, ownerId, name);
      const { changes } = getDb()
        .prepare(`DELETE FROM secrets ${WHERE_KEY}`)
        .run(ownerType, ownerId, name);
      if (changes > 0) emit({ ownerType, ownerId, name, action: 'delete' });
      return changes > 0;
    },

    deleteByOwner(ownerType, ownerId) {
      assertOwner(ownerType, ownerId);
      const names = getDb()
        .prepare<[string, string], string>(
          'DELETE FROM secrets WHERE owner_type = ? AND owner_id = ? RETURNING name',
        )
        .pluck()
        .all(ownerType, ownerId);
      for (const name of names) emit({ ownerType, ownerId, name, action: 'delete' });
      return names.length;
    },

    listPlaintextForRedaction() {
      try {
        // Without secrets, do not make macOS ask for access to the keychain.
        const hasSecrets = getDb().prepare('SELECT 1 FROM secrets LIMIT 1').get() !== undefined;
        if (!hasSecrets || !cipher.isEncryptionAvailable()) return [];
        return readAll().entries.map((entry) => entry.value);
      } catch {
        return [];
      }
    },

    onChange(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },

    exportAll() {
      assertAvailable();
      return readAll();
    },

    importAll(entries) {
      for (const { ownerType, ownerId, name, value } of entries) {
        assertKey(ownerType, ownerId, name);
        assertValue(value);
      }
      assertAvailable();
      getDb().transaction(() => entries.forEach(upsert))();
      for (const { ownerType, ownerId, name } of entries) {
        emit({ ownerType, ownerId, name, action: 'set' });
      }
      return entries.length;
    },
  };
}
