import type { IpcMain, IpcMainInvokeEvent } from 'electron';
import {
  isIpcChannel,
  unknownChannelError,
  type IpcArgs,
  type IpcChannel,
  type IpcResponse,
} from '../../shared/ipc/channels';

export type IpcHandler<C extends IpcChannel> = (
  event: IpcMainInvokeEvent,
  ...args: IpcArgs<C>
) => IpcResponse<C> | Promise<IpcResponse<C>>;

export type IpcHandlers = { [C in IpcChannel]?: IpcHandler<C> };

/** The subset of ipcMain the registry needs. Lets tests pass a fake. */
export type IpcMainLike = Pick<IpcMain, 'handle'>;

/**
 * Registers request/response handlers. Throws before registering anything if a
 * handler targets a channel that is not in IPC_CHANNELS.
 */
export function registerIpcHandlers(ipcMain: IpcMainLike, handlers: IpcHandlers): void {
  const entries = Object.entries(handlers);
  for (const [channel] of entries) {
    if (!isIpcChannel(channel)) {
      throw unknownChannelError(channel);
    }
  }
  for (const [channel, handler] of entries) {
    if (handler) {
      ipcMain.handle(
        channel,
        handler as (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown,
      );
    }
  }
}
