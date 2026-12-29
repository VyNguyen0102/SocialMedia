/**
 * Single allow-list for all IPC traffic between main, preload and renderer.
 *
 * - IPC_CHANNELS: request/response channels (renderer -> main via invoke).
 * - IPC_EVENTS: push events (main -> renderer).
 *
 * Every later feature adds its channels and events here. Nothing may use raw
 * ipcRenderer.invoke / ipcRenderer.on / webContents.send outside the helpers in
 * src/preload/api.ts, src/main/ipc/register.ts and src/main/ipc/events.ts.
 */

/** Describes one request/response channel. */
export interface ChannelSpec<Args extends unknown[], Res> {
  args: Args;
  response: Res;
}

/** Request/response channel map: channel name -> argument and response types. */
export interface IpcChannelMap {
  'app:getVersion': ChannelSpec<[], string>;
}

/** Event map: event name -> payload type. */
export interface IpcEventMap {
  'app:ready': { version: string };
}

export type IpcChannel = keyof IpcChannelMap;
export type IpcEvent = keyof IpcEventMap;

export type IpcArgs<C extends IpcChannel> = IpcChannelMap[C]['args'];
export type IpcResponse<C extends IpcChannel> = IpcChannelMap[C]['response'];
export type IpcEventPayload<E extends IpcEvent> = IpcEventMap[E];

/**
 * Runtime allow-list of channels. The `satisfies` clause makes the compiler
 * fail if a channel is in the type map but missing here, or the other way round.
 */
export const IPC_CHANNELS = {
  'app:getVersion': true,
} as const satisfies Record<IpcChannel, true>;

/** Runtime allow-list of events. */
export const IPC_EVENTS = {
  'app:ready': true,
} as const satisfies Record<IpcEvent, true>;

export function isIpcChannel(name: unknown): name is IpcChannel {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(IPC_CHANNELS, name);
}

export function isIpcEvent(name: unknown): name is IpcEvent {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(IPC_EVENTS, name);
}

export function unknownChannelError(name: unknown): Error {
  return new Error(`Unknown IPC channel: ${String(name)}`);
}

export function unknownEventError(name: unknown): Error {
  return new Error(`Unknown IPC event: ${String(name)}`);
}
