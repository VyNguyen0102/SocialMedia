import type { AiErrorCode, AiFailure } from '../../shared/ai/types';

export type AiFetch = (url: string, init: RequestInit) => Promise<Response>;

/** A failed request to an AI provider. Its texts never contain the API key. */
export class AiError extends Error {
  override name = 'AiError';

  constructor(
    readonly code: AiErrorCode,
    /** The provider's own words, or the number of seconds of a timeout. */
    readonly detail: string,
    readonly status?: number,
    /** The answer was valid but stopped at the token limit before any text. */
    readonly cutOff?: { model: string },
  ) {
    super(
      code === 'timeout'
        ? `Timed out after ${detail} s`
        : status === undefined
          ? detail
          : `HTTP ${status}: ${detail}`,
    );
  }

  toFailure(): AiFailure {
    return {
      code: this.code,
      detail: this.detail,
      ...(this.status !== undefined && { status: this.status }),
    };
  }
}

/** Describes any error, for results shown in the window. */
export function toAiFailure(err: unknown): AiFailure {
  if (err instanceof AiError) return err.toFailure();
  return { code: 'failed', detail: err instanceof Error ? err.message : String(err) };
}

export function hideKey(text: string, key: string | null): string {
  if (!key) return text;
  const mask = key.length >= 8 ? `****${key.slice(-4)}` : '****';
  return text.replaceAll(key, mask);
}

const DETAIL_LENGTH = 300;

function errorDetail(body: string): string {
  try {
    const json = JSON.parse(body) as Record<string, unknown>;
    const error = json['error'];
    const candidates = [
      typeof error === 'object' && error !== null
        ? (error as { message?: unknown }).message
        : error,
      json['message'],
      json['detail'],
      Array.isArray(json['errors']) ? json['errors'].join('; ') : undefined,
    ];
    for (const text of candidates) if (typeof text === 'string' && text !== '') return text;
    if (json['detail']) return JSON.stringify(json['detail']).slice(0, DETAIL_LENGTH);
  } catch {
    // Not JSON.
  }
  return body.slice(0, DETAIL_LENGTH);
}

function statusCode(status: number): AiErrorCode {
  if (status === 401 || status === 403) return 'auth';
  if (status === 404) return 'not_found';
  return status === 429 ? 'rate_limited' : 'http';
}

export interface RequestOptions extends RequestInit {
  timeoutSec: number;
  key: string | null;
  cancel?: AbortSignal | undefined;
}

export interface AiResponse {
  status: number;
  bytes: Buffer;
  json<T>(): T;
}

/** Sends a request and reads the whole answer within the time limit. Throws AiError. */
export async function request(
  fetch: AiFetch,
  url: string,
  { timeoutSec, key, cancel, ...init }: RequestOptions,
): Promise<AiResponse> {
  if (cancel?.aborted) throw new AiError('canceled', 'Canceled');
  const controller = new AbortController();
  let stop!: (error: AiError) => void;
  // Not every fetch rejects at once when it is aborted.
  const stopped = new Promise<never>((_resolve, reject) => {
    stop = (error) => {
      reject(error);
      controller.abort();
    };
  });
  const timer = setTimeout(
    () => stop(new AiError('timeout', String(timeoutSec))),
    timeoutSec * 1000,
  );
  const onCancel = (): void => stop(new AiError('canceled', 'Canceled'));
  cancel?.addEventListener('abort', onCancel);
  try {
    const run = async (): Promise<{ status: number; ok: boolean; bytes: Buffer }> => {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const bytes = Buffer.from(await response.arrayBuffer());
      return { status: response.status, ok: response.ok, bytes };
    };
    const { status, ok, bytes } = await Promise.race([run(), stopped]);
    if (!ok) {
      const detail = hideKey(errorDetail(bytes.toString('utf8')), key);
      throw new AiError(statusCode(status), detail, status);
    }
    return {
      status,
      bytes,
      json: <T>() => {
        try {
          return JSON.parse(bytes.toString('utf8')) as T;
        } catch {
          throw new AiError('bad_response', 'Malformed JSON');
        }
      },
    };
  } catch (err) {
    if (err instanceof AiError) throw err;
    const cause = err instanceof Error ? (err.cause ?? err) : err;
    const text = cause instanceof Error ? cause.message : String(cause);
    throw new AiError('network', hideKey(text, key));
  } finally {
    clearTimeout(timer);
    cancel?.removeEventListener('abort', onCancel);
  }
}

export function jsonBody(headers: Record<string, string>, body: unknown): RequestInit {
  return {
    method: 'POST',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}
