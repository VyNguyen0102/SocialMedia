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

export type { Api, Unsubscribe };

/** The subset of ipcRenderer the API needs. Lets tests pass a fake. */
export type IpcRendererLike = Pick<IpcRenderer, 'invoke' | 'on' | 'removeListener'>;

export function createApi(ipcRenderer: IpcRendererLike): Api {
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

  return {
    invoke,
    on,
    app: {
      getVersion: () => invoke('app:getVersion'),
    },
  };
}
