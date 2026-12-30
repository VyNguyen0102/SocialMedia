import type { IpcErrorCode, IpcResult } from '../../shared/ipc/errors';

/** An error whose code is passed on to the renderer. */
export class CodedError extends Error {
  constructor(
    readonly code: IpcErrorCode,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
  }
}

function toFailure(err: unknown): IpcResult<never> {
  const code = err instanceof CodedError ? err.code : 'INTERNAL_ERROR';
  const message = err instanceof Error ? err.message : String(err);
  return { ok: false, error: { code, message } };
}

/** Runs an operation and returns its outcome as an envelope; never throws. */
export function toIpcResult<T>(operation: () => T): IpcResult<T> {
  try {
    return { ok: true, value: operation() };
  } catch (err) {
    return toFailure(err);
  }
}

export async function toIpcResultAsync<T>(operation: () => Promise<T>): Promise<IpcResult<T>> {
  try {
    return { ok: true, value: await operation() };
  } catch (err) {
    return toFailure(err);
  }
}
