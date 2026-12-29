import type { IpcArgs, IpcChannel, IpcEvent, IpcEventPayload, IpcResponse } from './channels';

export type Unsubscribe = () => void;

/** Shape of window.api, exposed by the preload. */
export interface Api {
  invoke<C extends IpcChannel>(channel: C, ...args: IpcArgs<C>): Promise<IpcResponse<C>>;
  on<E extends IpcEvent>(event: E, listener: (payload: IpcEventPayload<E>) => void): Unsubscribe;
  app: {
    getVersion(): Promise<string>;
  };
}
