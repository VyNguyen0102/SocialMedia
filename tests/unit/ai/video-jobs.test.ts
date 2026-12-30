import { expect, it, vi } from 'vitest';
import { createAiRegistry } from '../../../src/main/ai/registry';
import { createVideoJobs } from '../../../src/main/ai/video-jobs';
import { findVideoUrl } from '../../../src/main/ai/videos';
import type { MediaOrigin } from '../../../src/main/media/service';
import type { MediaItem } from '../../../src/shared/media/types';
import { fakeFetch, json, prepare, type Answer, type Sent } from '../helpers/ai';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();
const MODELS: Record<string, string> = {
  ...{ gemini: 'gemini-omni-1.2-flash', replicate: 'owner/name', fal: 'fal-ai/kling/video' },
};
const VIDEO = 'http://cdn.test/v.mp4';

function setup(type: string, answer: (sent: Sent, index: number) => Answer) {
  const db = openDb();
  const { getDb, secrets } = prepare(db);
  const registry = createAiRegistry(getDb, secrets);
  const providerId = registry.save({
    ...{ kind: 'video', type, name: type, baseUrl: 'http://ai.test', model: MODELS[type] ?? '' },
    ...{ options: {}, apiKey: 'test-key-1' },
  });
  const { fetch, sent } = fakeFetch(answer);
  const clock = { now: new Date('2027-01-01T10:00:00Z') };
  const origins: (MediaOrigin | undefined)[] = [];
  const onFinished = vi.fn();
  const onVideo = vi.fn();
  const create = () =>
    createVideoJobs({
      ...{ getDb, registry, fetch, onFinished, onVideo, onChanged: vi.fn(), logError: vi.fn() },
      now: () => clock.now,
      media: {
        importFile: (path, origin) => {
          origins.push(origin);
          db.prepare(
            `INSERT OR IGNORE INTO media (id, kind, file_path, sha256, mime, width, height, size,
               source, original_name, created_at)
             VALUES ('v1', 'video', 'v.mp4', 'abc', 'video/mp4', 1, 1, 1, 'generated', 'v', '')`,
          ).run();
          return Promise.resolve({ name: path, status: 'added', item: { id: 'v1' } as MediaItem });
        },
      },
    });
  const jobs = create();
  const add = async (prompt = 'a cat'): Promise<string> => {
    const duration = type === 'gemini' ? 8 : 5;
    const params = { aspect: '16:9', duration } as const;
    const id = jobs.create({ providerId, prompt, params, target: null });
    await settle();
    return id;
  };
  const job = (id: string) => jobs.list().find((item) => item.id === id);
  const wait = (minutes: number): void => {
    clock.now = new Date(clock.now.getTime() + minutes * 60_000);
  };
  return {
    db,
    registry,
    providerId,
    sent,
    jobs,
    create,
    add,
    job,
    wait,
    origins,
    onFinished,
    onVideo,
  };
}
/** Lets the requests of a tick that runs by itself finish. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

const replicate =
  (poll: () => Answer) =>
  (sent: Sent): Answer => {
    if (sent.url === VIDEO) return new Response('video');
    if (sent.url.endsWith('/cancel')) return json({});
    return sent.method === 'POST' ? json({ id: 'p1' }) : poll();
  };

it('TC-4, 15: shows progress, then stores the video', async () => {
  let state: object = { status: 'processing', logs: '10%\n40%|####' };
  const t = setup(
    'replicate',
    replicate(() => json(state)),
  );
  const id = await t.add();
  expect(t.sent[0]?.body).toEqual({
    input: { prompt: 'a cat', aspect_ratio: '16:9', duration: 5 },
  });
  await t.jobs.tick();
  expect(t.job(id)).toMatchObject({ status: 'running', progress: 40 });
  state = { status: 'succeeded', output: VIDEO };
  await t.jobs.tick();
  expect(t.job(id)).toMatchObject({ status: 'succeeded', mediaId: 'v1', progress: 100 });
  expect(t.origins).toEqual([{ source: 'generated', prompt: 'a cat' }]);
  expect(t.onFinished).toHaveBeenCalledTimes(1);
  await t.jobs.tick();
  expect(t.onVideo).toHaveBeenCalledTimes(1);
});

it('TC-5: fal.ai shows the place in the queue', async () => {
  const t = setup('fal', ({ method }) =>
    json(method === 'POST' ? { request_id: 'r1' } : { status: 'IN_QUEUE', queue_position: 3 }),
  );
  const id = await t.add();
  expect(t.sent[0]?.body).toMatchObject({ duration: '5' });
  await t.jobs.tick();
  expect(t.job(id)).toMatchObject({ status: 'running', progress: null, queuePosition: 3 });
  expect(t.sent.at(-1)?.url).toBe('http://ai.test/fal-ai/kling/requests/r1/status');
});

it('Gemini: runs in the background and sends the key to its own host only', async () => {
  let uri = 'http://ai.test/files/f1:download?alt=media';
  const t = setup('gemini', ({ method, url }) => {
    if (method === 'POST') return json({ id: 'i1', status: 'in_progress' });
    if (!url.endsWith('/interactions/i1')) return new Response('video');
    const content = [{ type: 'video', uri }];
    return json({ status: 'completed', steps: [{ type: 'model_output', content }] });
  });
  const id = await t.add();
  expect(t.sent[0]).toMatchObject({
    url: 'http://ai.test/interactions',
    headers: { 'x-goog-api-key': 'test-key-1' },
    body: {
      background: true,
      response_format: { type: 'video', aspect_ratio: '16:9', duration: '8s' },
    },
  });
  await t.jobs.tick();
  expect(t.job(id)?.status).toBe('succeeded');
  expect(t.sent.at(-1)?.headers).toEqual({ 'x-goog-api-key': 'test-key-1' });
  uri = VIDEO;
  await t.add();
  await t.jobs.tick();
  expect(t.sent.at(-1)).toMatchObject({ url: VIDEO, headers: {} });
});

it('Gemini: follows a redirect without the key', async () => {
  const t = setup('gemini', ({ method, url }) => {
    if (method === 'POST') return json({ id: 'i1', status: 'in_progress' });
    if (url === 'http://ai.test/file') {
      return new Response(null, { status: 302, headers: { location: VIDEO } });
    }
    if (url === VIDEO) return new Response('video');
    const content = [{ type: 'video', uri: 'http://ai.test/file' }];
    return json({ status: 'completed', steps: [{ type: 'model_output', content }] });
  });
  const id = await t.add();
  await t.jobs.tick();
  expect(t.job(id)?.status).toBe('succeeded');
  expect(t.sent.slice(-2)).toMatchObject([
    { url: 'http://ai.test/file', headers: { 'x-goog-api-key': 'test-key-1' } },
    { url: VIDEO },
  ]);
  expect(t.sent.at(-1)?.headers).toEqual({});
});

it('TC-6, 7: goes on after a restart without sending the job again', async () => {
  let state: object = { status: 'processing' };
  const t = setup(
    'replicate',
    replicate(() => json(state)),
  );
  const id = await t.add();
  t.wait(45);
  state = { status: 'succeeded', output: [VIDEO] };
  await t.create().tick();
  expect(t.job(id)?.status).toBe('succeeded');
  expect(t.sent.filter(({ method }) => method === 'POST')).toHaveLength(1);
});

it('does not repeat a job when the app closed before the answer', async () => {
  const t = setup(
    'replicate',
    replicate(() => json({ status: 'processing' })),
  );
  const id = await t.add();
  t.db.prepare('UPDATE video_jobs SET external_id = NULL').run();
  await t.create().tick();
  expect(t.job(id)).toMatchObject({ status: 'failed', errorCode: 'interrupted' });
  expect(t.sent).toHaveLength(1);
});

it('TC-8: the time limit starts with the submission', async () => {
  const t = setup(
    'replicate',
    replicate(() => json({ status: 'processing' })),
  );
  const id = await t.add();
  t.wait(29);
  await t.jobs.tick();
  expect(t.job(id)?.status).toBe('running');
  t.wait(1);
  await t.jobs.tick();
  expect(t.job(id)).toMatchObject({ status: 'failed', errorCode: 'timeout', mayCharge: false });
  expect(t.sent.at(-1)?.url).toMatch(/p1\/cancel$/);
});

it('TC-9, 11: canceling is final; a failed cancel leaves a warning', async () => {
  let cancelStatus = 200;
  const t = setup('replicate', (sent) => {
    if (sent.url.endsWith('/cancel')) return json({}, cancelStatus);
    return sent.method === 'POST'
      ? json({ id: 'p1' })
      : json({ status: 'succeeded', output: VIDEO });
  });
  const first = await t.add();
  await t.jobs.cancel(first);
  await t.jobs.tick();
  expect(t.job(first)).toMatchObject({ status: 'cancelled', mayCharge: false, mediaId: null });
  cancelStatus = 500;
  const second = await t.add();
  await t.jobs.cancel(second);
  expect(t.job(second)).toMatchObject({ status: 'cancelled', mayCharge: true });
  expect(t.origins).toEqual([]);
});

it('TC-12: a cancel wins against a success that arrives later', async () => {
  let answer!: (response: Response) => void;
  const t = setup(
    'replicate',
    replicate(() => json({ status: 'processing' })),
  );
  const id = await t.add();
  const late = new Promise<Response>((resolve) => (answer = resolve));
  vi.spyOn(Response.prototype, 'arrayBuffer').mockImplementationOnce(async () =>
    (await late).arrayBuffer(),
  );
  const tick = t.jobs.tick();
  await t.jobs.cancel(id);
  answer(json({ status: 'succeeded', output: VIDEO }));
  await tick;
  expect(t.job(id)?.status).toBe('cancelled');
  expect(t.sent.some(({ url }) => url === VIDEO)).toBe(false);
});

it('TC-13, 14: failed submissions and missing providers', async () => {
  const t = setup('replicate', () => json({ detail: 'no credit' }, 402));
  const id = await t.add();
  expect(t.job(id)).toMatchObject({ status: 'failed', errorCode: 'submit_failed' });
  expect(t.job(id)?.error).toContain('no credit');

  const other = setup(
    'replicate',
    replicate(() => json({ status: 'processing' })),
  );
  const running = await other.add();
  other.registry.delete(other.providerId);
  const requests = other.sent.length;
  await other.jobs.tick();
  expect(other.job(running)).toMatchObject({ status: 'failed', errorCode: 'provider_missing' });
  expect(other.sent).toHaveLength(requests);
});

it('TC-16: a failed download can be repeated', async () => {
  let broken = true;
  let state: object = { status: 'succeeded', output: VIDEO };
  const t = setup('replicate', (sent) => {
    if (sent.url === VIDEO) return new Response('x', { status: broken ? 503 : 200 });
    return json(sent.method === 'POST' ? { id: 'p1' } : state);
  });
  const id = await t.add();
  await t.jobs.tick();
  expect(t.job(id)).toMatchObject({ status: 'failed', errorCode: 'download_failed' });
  broken = false;
  await t.jobs.retryDownload(id);
  expect(t.job(id)).toMatchObject({ status: 'succeeded', errorCode: null, mediaId: 'v1' });
  expect(t.sent.filter(({ method }) => method === 'POST')).toHaveLength(1);

  broken = true;
  const lost = await t.add();
  await t.jobs.tick();
  state = { status: 'failed', error: 'gone' };
  await t.jobs.retryDownload(lost);
  expect(t.job(lost)?.errorCode).toBe('expired');
});

it('TC-17: runs three jobs at once', async () => {
  const t = setup(
    'replicate',
    replicate(() => json({ status: 'processing' })),
  );
  const ids = [await t.add('1'), await t.add('2'), await t.add('3'), await t.add('4')];
  await t.jobs.tick();
  expect(ids.map((id) => t.job(id)?.status)).toEqual(['running', 'running', 'running', 'queued']);
  await t.jobs.cancel(ids[0] ?? '');
  await t.jobs.tick();
  expect(t.job(ids[3] ?? '')?.status).toBe('running');
});

it('finds the address in different outputs', () => {
  expect(findVideoUrl({ video: { url: VIDEO } })).toBe(VIDEO);
  expect(findVideoUrl({ videos: [{ url: VIDEO }] })).toBe(VIDEO);
  expect(findVideoUrl([VIDEO])).toBe(VIDEO);
  expect(findVideoUrl({ text: 'nothing' })).toBeNull();
});
