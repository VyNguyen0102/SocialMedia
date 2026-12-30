import type { TFunction } from 'i18next';
import type { IpcArgs, IpcChannel, IpcResponse } from '../../shared/ipc/channels';
import {
  getIpcErrorCode,
  unwrapIpcResult,
  type IpcErrorCode,
  type IpcResult,
} from '../../shared/ipc/errors';

/** What a channel returns when it succeeds. */
export type CallValue<C extends IpcChannel> = IpcResponse<C> extends IpcResult<infer T> ? T : never;

/** Calls a main process channel and returns its value; rejects if it failed. */
export async function call<C extends IpcChannel>(
  channel: C,
  ...args: IpcArgs<C>
): Promise<CallValue<C>> {
  const result = await window.api.invoke(channel, ...args);
  return unwrapIpcResult(result as IpcResult<CallValue<C>>);
}

/** Translated text for an error thrown by call() or window.api. */
export function errorText(t: TFunction, err: unknown): string {
  return t(`errors.${(getIpcErrorCode(err) ?? 'INTERNAL_ERROR') as IpcErrorCode}`);
}
