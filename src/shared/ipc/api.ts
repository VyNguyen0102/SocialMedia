import type { LogLevel } from '../logging/types';
import type {
  SecretDeleted,
  SecretEntry,
  SecretRef,
  SecretSaved,
  SecretStatus,
} from '../secrets/types';
import type { SettingKey, SettingValue } from '../settings/schema';
import type { IpcArgs, IpcChannel, IpcEvent, IpcEventPayload, IpcResponse } from './channels';

export type Unsubscribe = () => void;

/** Shape of window.api, exposed by the preload. */
export interface Api {
  invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResponse<C>>;
  on<E extends IpcEvent>(event: E, listener: (payload: IpcEventPayload<E>) => void): Unsubscribe;
  /** Path of a file the user chose or dropped; '' if it is not on disk. */
  getPathForFile(file: File): string;
  app: {
    getVersion(): Promise<string>;
  };
  /** Writes to the app's log. */
  log: Record<LogLevel, (message: string) => void>;
  /** Rejects with a '[CODE] message' error; see getIpcErrorCode(). */
  settings: {
    get<K extends SettingKey>(key: K): Promise<SettingValue<K>>;
    set<K extends SettingKey>(key: K, value: SettingValue<K>): Promise<SettingValue<K>>;
  };
  /** Write-only for values: reads return a masked status, never the plaintext. */
  secrets: {
    set(entry: SecretEntry): Promise<SecretSaved>;
    get(ref: SecretRef): Promise<SecretStatus>;
    delete(ref: SecretRef): Promise<SecretDeleted>;
  };
}
