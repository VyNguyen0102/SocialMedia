import { parseObject } from '../../shared/ai/providers';
import type { VideoParams } from '../../shared/ai/videos';
import { AiError, jsonBody, request, type AiFetch } from './http';
import type { AiProviderConfig } from './registry';
import { falJobs, replicateJobs, trimBase, type RemoteJobs } from './remote-jobs';

/** A finished video: an address, or the file itself. */
export type VideoResult = { url: string } | { data: Buffer };

export interface VideoAdapter extends Pick<RemoteJobs, 'poll' | 'cancel'> {
  submit(prompt: string, params: VideoParams): Promise<string>;
  /** Null if the output has no video. */
  getResult(output: unknown): VideoResult | null;
  /** Headers for the download. */
  headersFor(url: string): Record<string, string>;
}

const REQUEST_SEC = 30;
// The answer of a finished job can contain the whole video.
const RESULT_SEC = 300;

/** Finds the address in the output formats of the many models. */
export function findVideoUrl(output: unknown): string | null {
  if (typeof output === 'string') return /^https?:\/\//.test(output) ? output : null;
  if (Array.isArray(output)) {
    for (const item of output) {
      const url = findVideoUrl(item);
      if (url) return url;
    }
    return null;
  }
  if (typeof output !== 'object' || output === null) return null;
  const { video, videos, output: inner, url } = output as Record<string, unknown>;
  return findVideoUrl(video) ?? findVideoUrl(videos) ?? findVideoUrl(inner) ?? findVideoUrl(url);
}

interface Interaction {
  id?: string;
  status?: string;
  errors?: { message?: string }[];
  steps?: { type?: string; content?: { type?: string; uri?: string; data?: string }[] }[];
}

/** Gemini Omni through the Interactions API, in the background. */
function geminiVideos(fetch: AiFetch, config: AiProviderConfig): VideoAdapter {
  const base = trimBase(config.baseUrl);
  const key = config.key ?? '';
  const headers = { 'x-goog-api-key': key, 'Api-Revision': '2026-05-20' };
  const send = (path: string, init: RequestInit = { headers }, timeoutSec = REQUEST_SEC) =>
    request(fetch, `${base}/interactions${path}`, { ...init, timeoutSec, key: config.key });
  return {
    async submit(prompt, { aspect, duration }) {
      const format = { type: 'video', aspect_ratio: aspect, delivery: 'uri' };
      const body = {
        ...{ model: config.model, input: prompt, background: true },
        response_format: { ...format, ...(duration !== null && { duration: `${duration}s` }) },
      };
      const { id } = (await send('', jsonBody(headers, body))).json<Interaction>();
      if (!id) throw new AiError('bad_response', 'No interaction id');
      return id;
    },
    async poll(id) {
      const path = `/${encodeURIComponent(id)}`;
      const job = (await send(path, { headers }, RESULT_SEC)).json<Interaction>();
      if (job.status === 'in_progress') {
        return { state: 'running', progress: null, queuePosition: null };
      }
      if (job.status === 'completed') return { state: 'succeeded', output: job };
      const words = (job.errors ?? []).flatMap(({ message }) => message ?? []).join('; ');
      return { state: 'failed', error: words || `Gemini status: ${job.status ?? 'unknown'}` };
    },
    async cancel(id) {
      await send(`/${encodeURIComponent(id)}/cancel`, { method: 'POST', headers });
    },
    getResult(output) {
      const video = ((output as Interaction).steps ?? [])
        .flatMap(({ content }) => content ?? [])
        .find(({ type }) => type === 'video');
      if (video?.uri) return { url: video.uri };
      return video?.data ? { data: Buffer.from(video.data, 'base64') } : null;
    },
    // The key must not go to any other origin (scheme + host + port).
    headersFor: (url): Record<string, string> =>
      URL.canParse(url) && URL.canParse(base) && new URL(url).origin === new URL(base).origin
        ? { 'x-goog-api-key': key }
        : {},
  };
}

export function createVideoAdapter(fetch: AiFetch, config: AiProviderConfig): VideoAdapter {
  if (config.type === 'gemini') return geminiVideos(fetch, config);
  const isFal = config.type === 'fal';
  const jobs = isFal ? falJobs(fetch, config) : replicateJobs(fetch, config);
  const extra = parseObject(config.options.extraInput ?? '') ?? {};
  return {
    submit: (prompt, { aspect, duration }) =>
      jobs.submit({
        ...{ prompt, aspect_ratio: aspect },
        // Most models at fal.ai take the seconds as text.
        ...(duration !== null && { duration: isFal ? String(duration) : duration }),
        ...extra,
      }),
    poll: (id) => jobs.poll(id),
    cancel: (id) => jobs.cancel(id),
    getResult(output) {
      const url = findVideoUrl(output);
      return url === null ? null : { url };
    },
    headersFor: () => ({}),
  };
}
