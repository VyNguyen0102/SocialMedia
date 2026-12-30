import type { IpcRenderer, IpcRendererEvent } from 'electron';
import {
  isIpcChannel,
  isIpcEvent,
  unknownChannelError,
  unknownEventError,
  type IpcArgs,
  type IpcChannel,
  type IpcEvent,
  type IpcEventPayload,
  type IpcResponse,
} from '../shared/ipc/channels';
import type { Api, Unsubscribe } from '../shared/ipc/api';
import { unwrapIpcResult } from '../shared/ipc/errors';
import type { LogLevel } from '../shared/logging/types';
import type { SettingKey, SettingSetRequest, SettingValue } from '../shared/settings/schema';

export type { Api, Unsubscribe };

/** The subset of ipcRenderer the API needs. Lets tests pass a fake. */
export type IpcRendererLike = Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>;

export function createApi(
  ipcRenderer: IpcRendererLike,
  getPathForFile: Api['getPathForFile'] = () => '',
): Api {
  const invoke = <C extends IpcChannel>(
    channel: C,
    ...args: IpcArgs<C>
  ): Promise<IpcResponse<C>> => {
    if (!isIpcChannel(channel)) {
      return Promise.reject(unknownChannelError(channel));
    }
    return ipcRenderer.invoke(channel, ...args) as Promise<IpcResponse<C>>;
  };

  const on = <E extends IpcEvent>(
    event: E,
    listener: (payload: IpcEventPayload<E>) => void,
  ): Unsubscribe => {
    if (!isIpcEvent(event)) {
      throw unknownEventError(event);
    }
    const wrapper = (_event: IpcRendererEvent, payload: IpcEventPayload<E>): void => {
      listener(payload);
    };
    ipcRenderer.on(event, wrapper);
    let subscribed = true;
    return () => {
      if (!subscribed) return;
      subscribed = false;
      ipcRenderer.removeListener(event, wrapper);
    };
  };

  const log =
    (level: LogLevel) =>
    (message: string): void =>
      void invoke('logs:write', { level, message });

  return {
    invoke,
    on,
    getPathForFile,
    app: {
      getVersion: () => invoke('app:getVersion'),
    },
    log: { error: log('error'), warn: log('warn'), info: log('info'), debug: log('debug') },
    settings: {
      get: async <K extends SettingKey>(key: K) =>
        unwrapIpcResult(await invoke('settings:get', { key })) as SettingValue<K>,
      set: async <K extends SettingKey>(key: K, value: SettingValue<K>) =>
        unwrapIpcResult(
          await invoke('settings:set', { key, value } as SettingSetRequest),
        ) as SettingValue<K>,
    },
    secrets: {
      set: async (entry) => unwrapIpcResult(await invoke('secrets:set', entry)),
      get: async (ref) => unwrapIpcResult(await invoke('secrets:get', ref)),
      delete: async (ref) => unwrapIpcResult(await invoke('secrets:delete', ref)),
    },
  };
}
