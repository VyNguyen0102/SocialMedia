import type { SecretRef, SecretStatus } from '../../shared/secrets/types';
import type { IpcHandlers } from '../ipc/register';
import { toIpcResult } from '../ipc/result';
import { SecretUnreadableError, type SecretStore } from './store';

/** Shows the last 4 characters, and only for values of 8 or more characters. */
export function maskSecret(value: string): string {
  const chars = [...value];
  return chars.length >= 8 ? `****${chars.slice(-4).join('')}` : '****';
}

function readStatus(store: SecretStore, { ownerType, ownerId, name }: SecretRef): SecretStatus {
  try {
    const value = store.getSecret(ownerType, ownerId, name);
    return value === null
      ? { exists: false, masked: null, unreadable: false }
      : { exists: true, masked: maskSecret(value), unreadable: false };
  } catch (err) {
    if (err instanceof SecretUnreadableError) {
      return { exists: true, masked: null, unreadable: true };
    }
    throw err;
  }
}

/** The only secret channels the renderer gets. None of them returns plaintext. */
export function createSecretHandlers(store: SecretStore): IpcHandlers {
  return {
    'secrets:set': (_event, request) =>
      toIpcResult(() => {
        const { ownerType, ownerId, name, value } = request;
        store.setSecret(ownerType, ownerId, name, value);
        return { exists: true, masked: maskSecret(value) };
      }),
    'secrets:get': (_event, request) => toIpcResult(() => readStatus(store, request)),
    'secrets:delete': (_event, request) =>
      toIpcResult(() => ({
        deleted: store.deleteSecret(request.ownerType, request.ownerId, request.name),
      })),
  };
}
