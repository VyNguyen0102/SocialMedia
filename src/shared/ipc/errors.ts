/**
 * Error transport for IPC. Electron drops custom Error properties across
 * ipcMain.handle and contextBridge, so handlers return an IpcResult envelope and
 * the preload rethrows it with the code as a "[CODE] " message prefix.
 */
export type IpcErrorCode =
  | 'UNKNOWN_SETTING'
  | 'INVALID_SETTING_VALUE'
  | 'SECURE_STORAGE_UNAVAILABLE'
  | 'SECRET_UNREADABLE'
  | 'SECRET_VALUE_EMPTY'
  | 'INVALID_SECRET_KEY'
  | 'NOT_FOUND'
  | 'INVALID_ACCOUNT_NAME'
  | 'INVALID_ACCOUNT_NOTE'
  | 'TAG_NAME_REQUIRED'
  | 'TAG_NAME_TOO_LONG'
  | 'TAG_NAME_TAKEN'
  | 'INVALID_TAG_COLOR'
  | 'INVALID_ADDRESS'
  | 'INVALID_POST'
  | 'INVALID_SAMPLE'
  | 'INVALID_PRODUCT'
  | 'POST_PUBLISHING'
  | 'TELEGRAM_NOT_CONFIGURED'
  | 'ACCOUNT_LOGGED_OUT'
  | 'ACCOUNT_CHECKPOINT'
  | 'RECONNECT_REQUIRED'
  | 'SCHEDULER_PAUSED'
  | 'CONFIRM_REQUIRED'
  | 'INVALID_PERMALINK'
  | 'INVALID_TRANSITION'
  | 'INVALID_TIME'
  | 'INVALID_QUEUE_RULES'
  | 'INVALID_PROVIDER'
  | 'INVALID_PROMPT'
  | 'NO_AI_PROVIDER'
  | 'AI_BUSY'
  | 'INVALID_AI_INPUT'
  | 'INVALID_CROP'
  | 'INVALID_NETWORK'
  | 'NOT_A_BACKUP'
  | 'BACKUP_DAMAGED'
  | 'BACKUP_UNSAFE'
  | 'BACKUP_TOO_NEW'
  | 'BACKUP_BUSY'
  | 'WRONG_PASSWORD'
  | 'DISK_FULL'
  | 'SCAN_BUSY'
  | 'PAGE_NOT_SCANNABLE'
  | 'INVALID_SCAN'
  | 'NOTHING_TO_FETCH'
  | 'INTERNAL_ERROR';

export type IpcResult<T> =
  { ok: true; value: T } | { ok: false; error: { code: IpcErrorCode; message: string } };

/** Returns the value of an ok envelope, or throws an Error with the code prefix. */
export function unwrapIpcResult<T>(result: IpcResult<T>): T {
  if (result.ok) return result.value;
  throw new Error(`[${result.error.code}] ${result.error.message}`);
}

/** Reads the code from an error thrown by unwrapIpcResult, or null. */
export function getIpcErrorCode(err: unknown): string | null {
  if (!(err instanceof Error)) return null;
  return /^\[([A-Z_]+)\] /.exec(err.message)?.[1] ?? null;
}
