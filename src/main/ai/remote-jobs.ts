import { AiError, jsonBody, request, type AiFetch } from './http';
import type { AiProviderConfig } from './registry';

/** State of a job that runs at a provider. */
export type RemoteState =
  | { state: 'running'; progress: number | null; queuePosition: number | null }
  | { state: 'succeeded'; output: unknown }
  | { state: 'failed'; error: string };

/** A provider that answers later. The external id is all that is needed to go on after a restart. */
export interface RemoteJobs {
  submit(input: Record<string, unknown>): Promise<string>;
  poll(externalId: string): Promise<RemoteState>;
  cancel(externalId: string): Promise<void>;
}

const REQUEST_SEC = 30;
export const trimBase = (url: string): string => url.replace(/\/+$/, '');

export function replicateJobs(fetch: AiFetch, config: AiProviderConfig): RemoteJobs {
  const base = `${trimBase(config.baseUrl)}/v1`;
  const headers = { Authorization: `Bearer ${config.key ?? ''}` };
  const send = (path: string, init: RequestInit = { headers }) =>
    request(fetch, `${base}${path}`, { ...init, timeoutSec: REQUEST_SEC, key: config.key });
  return {
    async submit(input) {
      const { model } = config;
      const isVersion = /^[0-9a-f]{64}$/.test(model);
      if (!isVersion && !/^[\w.-]+\/[\w.-]+$/.test(model)) {
        throw new AiError('invalid_config', 'The model must have the form owner/name');
      }
      const response = await send(
        isVersion ? '/predictions' : `/models/${model}/predictions`,
        jsonBody(headers, isVersion ? { version: model, input } : { input }),
      );
      const { id } = response.json<{ id?: string }>();
      if (!id) throw new AiError('bad_response', 'No prediction id');
      return id;
    },
    async poll(id) {
      const body = (await send(`/predictions/${encodeURIComponent(id)}`)).json<{
        status: string;
        output?: unknown;
        error?: unknown;
        logs?: string | null;
      }>();
      if (body.status === 'succeeded') return { state: 'succeeded', output: body.output };
      if (body.status === 'failed') {
        const error = typeof body.error === 'string' ? body.error : 'unknown error';
        return { state: 'failed', error: `Replicate prediction failed: ${error}` };
      }
      if (body.status === 'canceled' || body.status === 'aborted') {
        return { state: 'failed', error: 'Replicate prediction was canceled' };
      }
      const percent = [...(body.logs ?? '').matchAll(/(\d{1,3})%/g)].at(-1)?.[1];
      const progress = percent === undefined ? null : Math.min(100, Number(percent));
      return { state: 'running', progress, queuePosition: null };
    },
    async cancel(id) {
      await send(`/predictions/${encodeURIComponent(id)}/cancel`, { method: 'POST', headers });
    },
  };
}

/** The address of a request has only the first two parts of the model's name. */
export function falRequestPath(model: string, id: string): string {
  return `${model.split('/').slice(0, 2).join('/')}/requests/${id}`;
}

export function falJobs(fetch: AiFetch, config: AiProviderConfig): RemoteJobs {
  const base = trimBase(config.baseUrl);
  const headers = { Authorization: `Key ${config.key ?? ''}` };
  const send = (path: string, init: RequestInit = { headers }) =>
    request(fetch, `${base}/${path}`, { ...init, timeoutSec: REQUEST_SEC, key: config.key });
  const failed = (detail: unknown): RemoteState => ({
    state: 'failed',
    error: `fal.ai request failed: ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`,
  });
  return {
    async submit(input) {
      const model = config.model.replace(/^\/+|\/+$/g, '');
      const { request_id: id } = (await send(model, jsonBody(headers, input))).json<{
        request_id?: string;
      }>();
      if (!id) throw new AiError('bad_response', 'No request id');
      return falRequestPath(model, id);
    },
    async poll(path) {
      const body = (await send(`${path}/status`)).json<{
        status: string;
        queue_position?: number;
        error?: unknown;
      }>();
      if (body.status !== 'COMPLETED') {
        const queuePosition = body.status === 'IN_QUEUE' ? (body.queue_position ?? null) : null;
        return { state: 'running', progress: null, queuePosition };
      }
      if (body.error) return failed(body.error);
      try {
        return { state: 'succeeded', output: (await send(path)).json() };
      } catch (err) {
        // The result of a failed request is an HTTP error; the job itself is over.
        const isAnswer = err instanceof AiError && ['http', 'bad_response'].includes(err.code);
        if (isAnswer && (err.status ?? 0) < 500) return failed(err.detail);
        throw err;
      }
    },
    async cancel(path) {
      await send(`${path}/cancel`, { method: 'PUT', headers });
    },
  };
}
