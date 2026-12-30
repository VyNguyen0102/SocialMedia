import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import { aiType } from '../../shared/ai/providers';
import {
  VIDEO_OPTIONS,
  type CreateJobInput,
  type JobErrorCode,
  type JobStatus,
  type VideoJob,
  type VideoParams,
} from '../../shared/ai/videos';
import type { MediaItem } from '../../shared/media/types';
import type { Db } from '../db/database';
import type { IpcHandlers } from '../ipc/register';
import { CodedError, toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { MediaService } from '../media/service';
import { AiError, hideKey, type AiFetch } from './http';
import type { AiProviderConfig, AiRegistry } from './registry';
import type { RemoteState } from './remote-jobs';
import { createVideoAdapter, type VideoAdapter } from './videos';

export interface VideoJobs {
  /** The newest ones, newest first. */
  list(): VideoJob[];
  create(input: CreateJobInput): string;
  cancel(id: string): Promise<void>;
  retryDownload(id: string): Promise<void>;
  /** Asks the providers about running jobs and starts waiting ones. */
  tick(): Promise<void>;
  start(): void;
  stop(): void;
}

export interface VideoJobsDeps {
  getDb: () => Db;
  registry: Pick<AiRegistry, 'getConfig'>;
  media: Pick<MediaService, 'importFile'>;
  fetch: AiFetch;
  onChanged: () => void;
  /** Called once for every job that succeeded or failed. */
  onFinished: (job: VideoJob) => void;
  onVideo: (item: MediaItem, target: CreateJobInput['target']) => void;
  logError?: (message: string) => void;
  now?: () => Date;
  tickMs?: number;
}

interface JobRow extends Omit<VideoJob, 'mayCharge'> {
  mayCharge: number;
  providerId: string;
  params: string;
  externalId: string | null;
  startedAt: string | null;
  postId: string | null;
  accountId: string | null;
}

const COLUMNS = `id, provider_id AS providerId, prompt, params, status, progress,
  queue_position AS queuePosition, external_id AS externalId, error_code AS errorCode, error,
  may_charge AS mayCharge, media_id AS mediaId, post_id AS postId, account_id AS accountId,
  created_at AS createdAt, started_at AS startedAt`;
const LISTED = 100;
const MAX_RUNNING = 3;
export const JOB_TIMEOUT_MIN = 30;
const DOWNLOAD_TIMEOUT_MS = 15 * 60_000;
const PROMPT_MAX = 10_000;

const toJob = (row: JobRow): VideoJob => {
  const { id, prompt, status, progress, queuePosition, errorCode, error, mediaId } = row;
  return {
    ...{ id, prompt, status, progress, queuePosition, errorCode, error, mediaId },
    ...{ mayCharge: row.mayCharge === 1, createdAt: row.createdAt },
  };
};
const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

export function createVideoJobs({
  getDb,
  registry,
  media,
  fetch,
  onChanged,
  onFinished,
  onVideo,
  logError = console.error,
  now = () => new Date(),
  tickMs = 10_000,
}: VideoJobsDeps): VideoJobs {
  /** Jobs with an open request, so that two ticks never work on the same one. */
  const busy = new Set<string>();
  let timer: NodeJS.Timeout | undefined;

  const find = (id: string): JobRow => {
    const row = getDb()
      .prepare<[string], JobRow>(`SELECT ${COLUMNS} FROM video_jobs WHERE id = ?`)
      .get(id);
    if (!row) throw new CodedError('NOT_FOUND', 'Job not found');
    return row;
  };
  const withStatus = (status: JobStatus): JobRow[] =>
    getDb()
      .prepare<[string], JobRow>(
        `SELECT ${COLUMNS} FROM video_jobs WHERE status = ? ORDER BY created_at, rowid`,
      )
      .all(status);
  const isRunning = (id: string): boolean => find(id).status === 'running';

  const fail = (id: string, code: JobErrorCode, error = ''): void => {
    getDb()
      .prepare(
        `UPDATE video_jobs SET status = 'failed', error_code = ?, error = ?, progress = NULL,
           queue_position = NULL, finished_at = ? WHERE id = ?`,
      )
      .run(code, error, now().toISOString(), id);
    onChanged();
    onFinished(toJob(find(id)));
  };

  /** Null if the provider or its key is gone. */
  const configOf = ({ providerId }: JobRow): AiProviderConfig | null => {
    try {
      const config = registry.getConfig(providerId);
      return aiType('video', config.type)?.keyRequired && !config.key ? null : config;
    } catch {
      return null;
    }
  };

  /** Stops the job at the provider; false if it may still run there. */
  const cancelRemote = async (adapter: VideoAdapter, externalId: string): Promise<boolean> => {
    try {
      await adapter.cancel(externalId);
      return true;
    } catch (err) {
      logError(`Could not cancel a video job: ${messageOf(err)}`);
      return false;
    }
  };
  const markMayCharge = (id: string): void => {
    getDb().prepare('UPDATE video_jobs SET may_charge = 1 WHERE id = ?').run(id);
    onChanged();
  };

  const download = async (
    job: JobRow,
    adapter: VideoAdapter,
    output: unknown,
  ): Promise<MediaItem> => {
    const result = adapter.getResult(output);
    if (!result) throw new Error('The provider returned no video');
    const folder = await mkdtemp(join(tmpdir(), 'smm-video-'));
    try {
      const words = job.prompt.replace(/[\\/:*?"<>|\s]+/g, ' ').trim();
      const path = join(folder, `${[...words].slice(0, 40).join('').trim() || 'video'}.mp4`);
      if ('data' in result) {
        await writeFile(path, result.data);
      } else {
        const signal = AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS);
        let currentUrl = result.url;
        let response: Response | null = null;
        for (let hops = 0; hops < 6; hops++) {
          if (
            !URL.canParse(currentUrl) ||
            !['http:', 'https:'].includes(new URL(currentUrl).protocol)
          ) {
            throw new Error('Unsupported video download URL');
          }
          const next = await fetch(currentUrl, {
            headers: adapter.headersFor(currentUrl),
            redirect: 'manual',
            signal,
          });
          if (next.status >= 300 && next.status < 400) {
            const location = next.headers.get('location');
            if (!location) throw new Error(`HTTP ${next.status}`);
            currentUrl = new URL(location, currentUrl).href;
            continue;
          }
          response = next;
          break;
        }
        if (!response || !response.ok || !response.body) {
          throw new Error(`HTTP ${response?.status ?? 'redirect'}`);
        }
        await pipeline(
          Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
          createWriteStream(path),
        );
      }
      const origin = { source: 'generated', prompt: job.prompt } as const;
      const imported = await media.importFile(path, origin);
      if (imported.status === 'rejected') throw new Error(imported.reason);
      return imported.item;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  };

  /** Stores the video, unless the user canceled the job in the meantime. */
  const finish = async (
    job: JobRow,
    adapter: VideoAdapter,
    output: unknown,
    key: string | null,
  ): Promise<void> => {
    const isWanted = (): boolean => find(job.id).status === job.status;
    if (!isWanted()) return;
    let item: MediaItem;
    try {
      item = await download(job, adapter, output);
    } catch (err) {
      if (isWanted()) fail(job.id, 'download_failed', hideKey(messageOf(err), key));
      return;
    }
    if (!isWanted()) return;
    getDb()
      .prepare(
        `UPDATE video_jobs SET status = 'succeeded', media_id = ?, error_code = NULL, error = NULL,
           progress = 100, queue_position = NULL, finished_at = ? WHERE id = ?`,
      )
      .run(item.id, now().toISOString(), job.id);
    // Read again: the post may be gone by now.
    const { postId, accountId } = find(job.id);
    const lostAccount = job.accountId !== null && accountId === null;
    onVideo(item, postId === null || lostAccount ? null : { postId, accountId });
    onChanged();
    onFinished(toJob(find(job.id)));
  };

  const submit = async (job: JobRow): Promise<void> => {
    const config = configOf(job);
    if (!config) return fail(job.id, 'provider_missing');
    // Written first: after a crash, the job must not be paid for twice.
    getDb()
      .prepare("UPDATE video_jobs SET status = 'running', started_at = ? WHERE id = ?")
      .run(now().toISOString(), job.id);
    onChanged();
    const adapter = createVideoAdapter(fetch, config);
    try {
      const externalId = await adapter.submit(job.prompt, JSON.parse(job.params) as VideoParams);
      getDb().prepare('UPDATE video_jobs SET external_id = ? WHERE id = ?').run(externalId, job.id);
      if (isRunning(job.id)) return;
      // Canceled while the request was on its way.
      if (!(await cancelRemote(adapter, externalId))) markMayCharge(job.id);
    } catch (err) {
      if (isRunning(job.id)) fail(job.id, 'submit_failed', messageOf(err));
    }
  };

  const poll = async (job: JobRow): Promise<void> => {
    const config = configOf(job);
    if (!config) return fail(job.id, 'provider_missing');
    // Without an id, the app was closed before the provider answered.
    if (job.externalId === null) return fail(job.id, 'interrupted');
    const adapter = createVideoAdapter(fetch, config);
    let state: RemoteState | null = null;
    try {
      state = await adapter.poll(job.externalId);
    } catch (err) {
      const isFinal =
        err instanceof AiError && ['auth', 'not_found', 'invalid_config'].includes(err.code);
      if (isFinal && isRunning(job.id)) return fail(job.id, 'provider_error', messageOf(err));
      // Anything else can pass, for example a lost connection.
      logError(`Could not check a video job: ${messageOf(err)}`);
    }
    if (!isRunning(job.id)) return;
    if (state?.state === 'succeeded') return finish(job, adapter, state.output, config.key);
    if (state?.state === 'failed') return fail(job.id, 'provider_error', state.error);
    if (now().getTime() - Date.parse(job.startedAt ?? '') >= JOB_TIMEOUT_MIN * 60_000) {
      fail(job.id, 'timeout');
      if (!(await cancelRemote(adapter, job.externalId))) markMayCharge(job.id);
      return;
    }
    if (!state) return;
    const { progress, queuePosition } = state;
    if (progress === job.progress && queuePosition === job.queuePosition) return;
    getDb()
      .prepare('UPDATE video_jobs SET progress = ?, queue_position = ? WHERE id = ?')
      .run(progress, queuePosition, job.id);
    onChanged();
  };

  const work = async (job: JobRow, run: (job: JobRow) => Promise<void>): Promise<void> => {
    if (busy.has(job.id)) return;
    busy.add(job.id);
    try {
      await run(job);
    } catch (err) {
      logError(`Video job ${job.id}: ${messageOf(err)}`);
    } finally {
      busy.delete(job.id);
    }
  };

  const tick = async (): Promise<void> => {
    await Promise.all(withStatus('running').map((job) => work(job, poll)));
    const free = MAX_RUNNING - withStatus('running').length;
    const next = withStatus('queued').slice(0, Math.max(0, free));
    await Promise.all(next.map((job) => work(job, submit)));
  };

  return {
    list: () =>
      getDb()
        .prepare<[number], JobRow>(
          `SELECT ${COLUMNS} FROM video_jobs ORDER BY created_at DESC, rowid DESC LIMIT ?`,
        )
        .all(LISTED)
        .map(toJob),

    create({ providerId, prompt, params, target }) {
      const options = VIDEO_OPTIONS[registry.getConfig(providerId).type];
      const isValid =
        prompt.trim() !== '' &&
        prompt.length <= PROMPT_MAX &&
        options?.aspects.includes(params.aspect) &&
        options.durations.includes(params.duration);
      if (!isValid) throw new CodedError('INVALID_AI_INPUT', 'Invalid video options');
      const id = randomUUID();
      getDb()
        .prepare(
          `INSERT INTO video_jobs (id, provider_id, prompt, params, status, post_id, account_id,
             created_at) VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)`,
        )
        .run(
          ...[id, providerId, prompt, JSON.stringify(params)],
          ...[target?.postId ?? null, target?.accountId ?? null, now().toISOString()],
        );
      onChanged();
      void tick();
      return id;
    },

    async cancel(id) {
      const job = find(id);
      if (job.status !== 'queued' && job.status !== 'running') return;
      getDb()
        .prepare(
          `UPDATE video_jobs SET status = 'cancelled', progress = NULL, queue_position = NULL,
             finished_at = ? WHERE id = ?`,
        )
        .run(now().toISOString(), id);
      onChanged();
      if (job.externalId === null) return;
      const config = configOf(job);
      const stopped =
        config && (await cancelRemote(createVideoAdapter(fetch, config), job.externalId));
      if (!stopped) markMayCharge(id);
    },

    retryDownload: (id) =>
      work(find(id), async (job) => {
        if (job.errorCode !== 'download_failed' || job.externalId === null) return;
        const config = configOf(job);
        if (!config) throw new CodedError('NOT_FOUND', 'The provider is gone');
        const adapter = createVideoAdapter(fetch, config);
        let state: RemoteState;
        try {
          state = await adapter.poll(job.externalId);
        } catch (err) {
          if (err instanceof AiError && err.code === 'not_found') return fail(id, 'expired');
          return fail(id, 'download_failed', messageOf(err));
        }
        if (state.state !== 'succeeded' || !adapter.getResult(state.output)) {
          return fail(id, 'expired');
        }
        await finish(job, adapter, state.output, config.key);
      }),

    tick,
    start() {
      void tick();
      timer = setInterval(() => void tick(), tickMs);
    },
    stop: () => clearInterval(timer),
  };
}

export function createVideoJobHandlers(jobs: VideoJobs): IpcHandlers {
  return {
    'jobs:list': () => toIpcResult(() => jobs.list()),
    'jobs:create': (_event, input) => toIpcResult(() => jobs.create(input)),
    'jobs:cancel': (_event, { id }) => toIpcResultAsync(() => jobs.cancel(id)),
    'jobs:retryDownload': (_event, { id }) => toIpcResultAsync(() => jobs.retryDownload(id)),
  };
}
