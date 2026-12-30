import { UNKNOWN_RESULT, type PublishResult } from '../../shared/scheduler/types';
import type { Fetch } from '../facebook/graph-client';

const RETRYABLE_CODES = [1, 2, 4, 17, 32, 613];
const TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 30 * 60_000;
/** Node and Chromium names of errors that happen before a request is sent. */
const NOT_SENT =
  /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ERR_(NAME_NOT_RESOLVED|CONNECTION_REFUSED|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED)/;

export class PublishError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly retryable = false,
    readonly retryAfterMs?: number,
  ) {
    super(message);
  }
}

export const unknownResult: Extract<PublishResult, { ok: false }> = {
  ...{ ok: false, retryable: false, code: UNKNOWN_RESULT },
  message: 'Unknown result, check the page',
};

export function errorDetails(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause as { code?: string } | undefined;
  return `${err.message} ${cause?.code ?? ''}`.trim();
}

export type Fields = Record<string, string | Blob>;

export interface Requests {
  /** final: this call makes the post public, so a lost answer must not be repeated. */
  post<T>(path: string, fields: Fields, final: boolean): Promise<T>;
  get<T>(path: string, params: Record<string, string>): Promise<T>;
  /** Sends a whole file to an upload address that the API gave out. */
  upload(url: string, file: Blob): Promise<void>;
  remove(path: string): Promise<void>;
}

/** Requests to Meta's APIs with one token, which never appears in an error. */
export function createRequests(base: string, token: string, fetch: Fetch): Requests {
  const send = async <T>(
    url: string,
    init: Parameters<Fetch>[1],
    timeoutMs: number,
    final: boolean,
  ): Promise<T> => {
    let response: Response;
    try {
      response = await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      const details = errorDetails(err).replaceAll(token, '***');
      if (final && !NOT_SENT.test(details)) {
        throw new PublishError(unknownResult.message, UNKNOWN_RESULT);
      }
      throw new PublishError(`Network error: ${details}`, 'NETWORK', true);
    }
    const body = (await response.json().catch(() => null)) as {
      error?: { message?: string; code?: number };
    } | null;
    const { status } = response;
    if (body?.error || status >= 400) {
      const code = body?.error?.code;
      const message = (body?.error?.message ?? `HTTP ${status}`).replaceAll(token, '***');
      const retryable = status >= 500 || (code !== undefined && RETRYABLE_CODES.includes(code));
      throw new PublishError(message, String(code ?? `HTTP_${status}`), retryable);
    }
    if (body === null) {
      if (final) throw new PublishError(unknownResult.message, UNKNOWN_RESULT);
      throw new PublishError('Unexpected answer from the server', null, true);
    }
    return body as T;
  };
  const address = (path: string, params: Record<string, string>): string => {
    const url = new URL(`${base}/${path}`);
    url.search = new URLSearchParams({ ...params, access_token: token }).toString();
    return url.href;
  };

  return {
    post(path, fields, final) {
      const body = new FormData();
      for (const [name, value] of Object.entries(fields)) body.set(name, value);
      body.set('access_token', token);
      const hasFile = Object.values(fields).some((value) => value instanceof Blob);
      const timeout = hasFile ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS;
      return send(`${base}/${path}`, { method: 'POST', body }, timeout, final);
    },
    get: (path, params) => send(address(path, params), {}, TIMEOUT_MS, false),
    async upload(url, file) {
      const headers = {
        Authorization: `OAuth ${token}`,
        offset: '0',
        file_size: String(file.size),
      };
      await send(url, { method: 'POST', body: file, headers }, UPLOAD_TIMEOUT_MS, false);
    },
    async remove(path) {
      await send(address(path, {}), { method: 'DELETE' }, TIMEOUT_MS, false);
    },
  };
}
