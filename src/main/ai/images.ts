import { randomInt, randomUUID } from 'node:crypto';
import { parseObject } from '../../shared/ai/providers';
import type { ImageShape } from '../../shared/ai/images';
import type { AiTestResult } from '../../shared/ai/types';
import { detectImageFormat } from '../media/image-format';
import { AiError, jsonBody, request, toAiFailure, type AiFetch, type RequestOptions } from './http';
import type { AiProviderConfig } from './registry';
import {
  falJobs,
  falRequestPath,
  replicateJobs,
  trimBase,
  type RemoteJobs,
  type RemoteState,
} from './remote-jobs';

export interface ImageRequest {
  prompt: string;
  shape: ImageShape;
  count: number;
  signal: AbortSignal;
  onProgress?: (done: number) => void;
}

export interface ImageBatch {
  images: Buffer[];
  failed: number;
  /** The last error, if images are missing. */
  error: AiError | null;
}

const SYNC_SEC = 180;
const POLL_MS = 2000;
const JOB_SEC = 5 * 60;
const TEST_SEC = 30;

const OPENAI_SIZES: Record<ImageShape, string> = {
  ...{ '1:1': '1024x1024', '4:5': '1024x1536', '16:9': '1536x1024', '9:16': '1024x1536' },
};
const FAL_SIZES: Record<ImageShape, string> = {
  ...{ '1:1': 'square_hd', '4:5': 'portrait_4_3', '16:9': 'landscape_16_9' },
  '9:16': 'portrait_16_9',
};
const COMFY_SIZES: Record<ImageShape, [number, number]> = {
  ...{ '1:1': [1024, 1024], '4:5': [896, 1120], '16:9': [1344, 768], '9:16': [768, 1344] },
};

/** Fills in a ComfyUI workflow; only the placeholders change. */
export function fillWorkflow(workflow: string, prompt: string, shape: ImageShape): unknown {
  const [width, height] = COMFY_SIZES[shape];
  const numbers: Record<string, number> = {
    ...{ '{{width}}': width, '{{height}}': height, '{{seed}}': randomInt(2 ** 47) },
  };
  const fill = (value: unknown): unknown => {
    if (typeof value === 'string')
      return numbers[value] ?? value.replaceAll('{{prompt}}', () => prompt);
    if (Array.isArray(value)) return value.map(fill);
    if (typeof value !== 'object' || value === null) return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fill(item)]));
  };
  return fill(JSON.parse(workflow));
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const done = (): void => {
      clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    };
    const timer = setTimeout(done, ms);
    signal.addEventListener('abort', done);
  });
}

type Submitted = Pick<RemoteJobs, 'poll' | 'cancel'>;

/** Waits for a job, and cancels it at the provider if it takes too long or the user stops it. */
async function waitForJob(jobs: Submitted, id: string, signal: AbortSignal): Promise<unknown> {
  const end = Date.now() + JOB_SEC * 1000;
  const stop = (error: AiError): never => {
    // The user does not wait for the answer.
    void jobs.cancel(id).catch(() => undefined);
    throw error;
  };
  for (;;) {
    await wait(POLL_MS, signal);
    if (signal.aborted) stop(new AiError('canceled', 'Canceled'));
    if (Date.now() >= end) stop(new AiError('timeout', String(JOB_SEC)));
    let job: RemoteState;
    try {
      job = await jobs.poll(id);
    } catch (err) {
      // A short network problem does not end the job.
      if (err instanceof AiError && ['network', 'timeout'].includes(err.code)) continue;
      throw err;
    }
    if (job.state === 'succeeded') return job.output;
    if (job.state === 'failed') throw new AiError('failed', job.error);
  }
}

interface ComfyHistory {
  status?: { status_str?: string; messages?: [string, { exception_message?: string }][] };
  outputs?: Record<string, { images?: Record<'filename' | 'subfolder' | 'type', string>[] }>;
}

export async function generateImages(
  fetch: AiFetch,
  config: AiProviderConfig,
  input: ImageRequest,
): Promise<ImageBatch> {
  const { prompt, shape, count, signal, onProgress } = input;
  if (!Number.isInteger(count) || count < 1 || count > 4) {
    throw new AiError('invalid_config', 'Count must be 1 to 4');
  }
  const { type, model, key } = config;
  const base = trimBase(config.baseUrl);
  const bearer = { Authorization: `Bearer ${key ?? ''}` };
  const extra = parseObject(config.options.extraInput ?? '') ?? {};
  const send = (url: string, init: RequestInit, timeoutSec = SYNC_SEC) =>
    request(fetch, url, { ...init, timeoutSec, key, cancel: signal } satisfies RequestOptions);
  const download = async (url: unknown): Promise<Buffer> => {
    if (
      typeof url !== 'string' ||
      !URL.canParse(url) ||
      !['http:', 'https:'].includes(new URL(url).protocol)
    ) {
      throw new AiError('bad_response', 'Provider returned no images');
    }
    try {
      return (await send(url, {})).bytes;
    } catch (err) {
      if (!(err instanceof AiError) || err.status === undefined) throw err;
      throw new AiError('failed', `Could not download image: HTTP ${err.status}`);
    }
  };
  const downloadAll = (urls: unknown[]): Promise<Buffer[]> => Promise.all(urls.map(download));

  const openai = async (missing: number): Promise<Buffer[]> => {
    const body = { model, prompt, n: missing, size: OPENAI_SIZES[shape] };
    const response = await send(`${base}/v1/images/generations`, jsonBody(bearer, body));
    const { data = [] } = response.json<{ data?: { b64_json?: string; url?: string }[] }>();
    return Promise.all(
      data.map((item) =>
        item.b64_json === undefined ? download(item.url) : Buffer.from(item.b64_json, 'base64'),
      ),
    );
  };
  const stability = async (): Promise<Buffer[]> => {
    const endpoint = model.startsWith('sd3') ? 'sd3' : model;
    const body = new FormData();
    body.set('prompt', prompt);
    body.set('aspect_ratio', shape);
    body.set('output_format', 'png');
    if (endpoint === 'sd3') body.set('model', model);
    const headers = { ...bearer, Accept: 'image/*' };
    const url = `${base}/v2beta/stable-image/generate/${encodeURIComponent(endpoint)}`;
    return [(await send(url, { method: 'POST', headers, body })).bytes];
  };
  const replicate = async (missing: number): Promise<Buffer[]> => {
    const jobs = replicateJobs(fetch, config);
    const id = await jobs.submit({ prompt, aspect_ratio: shape, num_outputs: missing, ...extra });
    const output = await waitForJob(jobs, id, signal);
    return downloadAll(Array.isArray(output) ? output : [output]);
  };
  const fal = async (missing: number): Promise<Buffer[]> => {
    const jobs = falJobs(fetch, config);
    const size = { image_size: FAL_SIZES[shape], num_images: missing };
    const id = await jobs.submit({ prompt, ...size, ...extra });
    const output = (await waitForJob(jobs, id, signal)) as { images?: { url?: string }[] };
    return downloadAll((output.images ?? []).map(({ url }) => url));
  };
  const comfyui = async (): Promise<Buffer[]> => {
    const workflow = fillWorkflow(config.options.workflow ?? '{}', prompt, shape);
    const body = { prompt: workflow, client_id: randomUUID() };
    let id: string;
    try {
      const answer = (await send(`${base}/prompt`, jsonBody({}, body), TEST_SEC)).json<{
        prompt_id: string;
      }>();
      id = answer.prompt_id;
    } catch (err) {
      if (err instanceof AiError && err.code === 'network') {
        throw new AiError('failed', `Cannot reach ComfyUI at ${base}. Is it running?`);
      }
      if (err instanceof AiError && err.status === 400) {
        throw new AiError('failed', `ComfyUI rejected workflow: ${err.detail}`);
      }
      throw err;
    }
    const jobs: Submitted = {
      async poll() {
        const url = `${base}/history/${encodeURIComponent(id)}`;
        const { [id]: job } = (await send(url, {}, TEST_SEC)).json<Record<string, ComfyHistory>>();
        if (!job) return { state: 'running', progress: null, queuePosition: null };
        if (job.status?.status_str !== 'error') return { state: 'succeeded', output: job.outputs };
        const problem = job.status.messages?.find(([name]) => name === 'execution_error')?.[1];
        const text = problem?.exception_message?.trim() ?? 'unknown error';
        return { state: 'failed', error: `ComfyUI execution error: ${text}` };
      },
      async cancel() {
        const options = { timeoutSec: TEST_SEC, key: null };
        await request(fetch, `${base}/queue`, { ...jsonBody({}, { delete: [id] }), ...options });
        // Without the id, ComfyUI would stop whatever is running, also other people's work.
        const body = jsonBody({}, { prompt_id: id });
        await request(fetch, `${base}/interrupt`, { ...body, ...options });
      },
    };
    const outputs = (await waitForJob(jobs, id, signal)) as ComfyHistory['outputs'];
    const files = Object.values(outputs ?? {}).flatMap(({ images = [] }) => images);
    if (files.length === 0) {
      throw new AiError('failed', 'ComfyUI workflow produced no images (add a SaveImage node)');
    }
    return downloadAll(
      files.map(
        ({ filename, subfolder, type: folder }) =>
          `${base}/view?${new URLSearchParams({ filename, subfolder, type: folder }).toString()}`,
      ),
    );
  };

  const adapters: Record<string, ((missing: number) => Promise<Buffer[]>) | undefined> = {
    ...{ openai, stability, replicate, fal, comfyui },
  };
  const adapter = adapters[type];
  if (!adapter) throw new AiError('invalid_config', `Unknown provider type ${type}`);
  // These make one image per request; the others get the number of missing images.
  const single = type === 'stability' || type === 'comfyui';

  const images: Buffer[] = [];
  let failed = 0;
  let error: AiError | null = null;
  for (let calls = 0; calls < count && images.length + failed < count; calls++) {
    const missing = count - images.length - failed;
    try {
      const batch = await adapter(missing);
      if (batch.length === 0) throw new AiError('failed', 'Provider returned no images');
      if (
        !batch.every((data) => {
          const format = detectImageFormat(data);
          return format !== null && format !== 'other';
        })
      ) {
        throw new AiError('failed', 'Provider returned non-image data');
      }
      images.push(...batch.slice(0, missing));
    } catch (err) {
      if (signal.aborted) throw new AiError('canceled', 'Canceled');
      error = err instanceof AiError ? err : new AiError('failed', String(err));
      // A wrong key or model fails for every image.
      const hopeless = ['auth', 'not_found', 'invalid_config', 'network'].includes(error.code);
      failed += single && !hopeless ? 1 : missing;
    }
    onProgress?.(images.length + failed);
  }
  return { images, failed: count - images.length, error };
}

const NO_REQUEST = '00000000-0000-0000-0000-000000000000';

/** Checks the key without making anything that costs money. */
export async function testRemote(fetch: AiFetch, config: AiProviderConfig): Promise<AiTestResult> {
  const { type, model, key } = config;
  const base = trimBase(config.baseUrl);
  const bearer = { Authorization: `Bearer ${key ?? ''}` };
  const checks: Record<string, [string, Record<string, string>] | undefined> = {
    openai: [`${base}/v1/models`, bearer],
    stability: [`${base}/v1/user/account`, bearer],
    replicate: [`${base}/v1/account`, bearer],
    fal: [
      `${base}/${falRequestPath(model, NO_REQUEST)}/status`,
      { Authorization: `Key ${key ?? ''}` },
    ],
    comfyui: [`${base}/system_stats`, {}],
    gemini: [`${base}/models/${encodeURIComponent(model)}`, { 'x-goog-api-key': key ?? '' }],
  };
  try {
    const [url, headers] = checks[type] ?? [];
    if (!url || !URL.canParse(url)) throw new AiError('invalid_config', 'Invalid base URL');
    await request(fetch, url, { headers: headers ?? {}, timeoutSec: TEST_SEC, key });
    return { ok: true, model: '' };
  } catch (err) {
    // There is no such request, so the key was accepted.
    if (type === 'fal' && err instanceof AiError && err.code === 'not_found') {
      return { ok: true, model: '' };
    }
    return { ok: false, ...toAiFailure(err) };
  }
}
