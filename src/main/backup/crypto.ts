import { createCipheriv, createDecipheriv, randomBytes, scrypt } from 'node:crypto';
import type { SecretEntry } from '../../shared/secrets/types';
import { CodedError } from '../ipc/result';

const PARAMS = { N: 131072, r: 8, p: 1 };
const MAX_MEMORY = 256 * 1024 * 1024;
const LENGTHS = { salt: 16, iv: 12, tag: 16 };

function deriveKey(password: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password.normalize('NFC'), salt, 32, { ...PARAMS, maxmem: MAX_MEMORY }, (err, key) =>
      err ? reject(err) : resolve(key),
    ),
  );
}

export async function encryptSecrets(entries: SecretEntry[], password: string): Promise<string> {
  const salt = randomBytes(LENGTHS.salt);
  const iv = randomBytes(LENGTHS.iv);
  const cipher = createCipheriv('aes-256-gcm', await deriveKey(password, salt), iv);
  const ciphertext = Buffer.concat([
    cipher.update(JSON.stringify(entries), 'utf8'),
    cipher.final(),
  ]);
  const encoded = Object.fromEntries(
    Object.entries({ salt, iv, tag: cipher.getAuthTag(), ciphertext }).map(([name, value]) => [
      name,
      value.toString('base64'),
    ]),
  );
  return JSON.stringify({ kdf: 'scrypt', ...PARAMS, ...encoded });
}

function damaged(): CodedError {
  return new CodedError('BACKUP_DAMAGED', 'The secrets in the backup are damaged');
}

function isEntry(value: unknown): value is SecretEntry {
  if (typeof value !== 'object' || value === null) return false;
  const entry = value as Record<string, unknown>;
  return ['ownerType', 'ownerId', 'name', 'value'].every((key) => typeof entry[key] === 'string');
}

export async function decryptSecrets(text: string, password: string): Promise<SecretEntry[]> {
  const read = (): Record<'salt' | 'iv' | 'tag' | 'ciphertext', Buffer> => {
    const data = JSON.parse(text) as Record<string, unknown>;
    // Other values could make this computer work for hours.
    const known = Object.entries(PARAMS).every(([name, value]) => data[name] === value);
    if (data['kdf'] !== 'scrypt' || !known) throw damaged();
    const decode = (name: string): Buffer => {
      const value = data[name];
      if (typeof value !== 'string') throw damaged();
      return Buffer.from(value, 'base64');
    };
    const parts = {
      ...{ salt: decode('salt'), iv: decode('iv') },
      ...{ tag: decode('tag'), ciphertext: decode('ciphertext') },
    };
    const fits = Object.entries(LENGTHS).every(
      ([name, length]) => parts[name as keyof typeof LENGTHS].length === length,
    );
    if (!fits) throw damaged();
    return parts;
  };
  let parts: ReturnType<typeof read>;
  try {
    parts = read();
  } catch {
    throw damaged();
  }
  const decipher = createDecipheriv('aes-256-gcm', await deriveKey(password, parts.salt), parts.iv);
  decipher.setAuthTag(parts.tag);
  let plain: string;
  try {
    plain = Buffer.concat([decipher.update(parts.ciphertext), decipher.final()]).toString('utf8');
  } catch {
    throw new CodedError('WRONG_PASSWORD', 'Wrong password');
  }
  let entries: unknown;
  try {
    entries = JSON.parse(plain);
  } catch {
    throw damaged();
  }
  if (!Array.isArray(entries) || !entries.every(isEntry)) throw damaged();
  return entries;
}
