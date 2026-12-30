import sharp from 'sharp';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { createImageStudio } from '../../../src/main/ai/image-studio';
import { fillWorkflow, generateImages, testRemote } from '../../../src/main/ai/images';
import type { MediaOrigin } from '../../../src/main/media/service';
import type { MediaItem } from '../../../src/shared/media/types';
import { config, fakeFetch, json, type Answer, type Sent } from '../helpers/ai';

let png: Buffer;
beforeAll(async () => {
  png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#0a0' } })
    .png()
    .toBuffer();
});
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const image = (): Response => new Response(new Uint8Array(png));
const provider = (type: string, model: string, options = {}) =>
  config({ kind: 'image', baseUrl: 'http://ai.test', key: 'test-key-1', type, model, options });

async function run(
  type: string,
  model: string,
  answer: (sent: Sent, index: number) => Answer,
  { count = 1, options = {}, signal = new AbortController().signal } = {},
) {
  const { fetch, sent } = fakeFetch(answer);
  const input = { prompt: 'a "cat"', shape: '16:9', count, signal } as const;
  const result = generateImages(fetch, provider(type, model, options), input);
  result.catch(() => undefined);
  await vi.advanceTimersByTimeAsync(20_000);
  return { batch: await result, sent };
}

it('OpenAI: asks for the missing images only', async () => {
  const b64 = png.toString('base64');
  const { batch, sent } = await run(
    'openai',
    'gpt-image-2.5-sunburst',
    (_sent, index) =>
      json({ data: index === 0 ? [{ b64_json: b64 }, { b64_json: b64 }] : [{ b64_json: b64 }] }),
    { count: 3 },
  );
  expect(batch).toMatchObject({ failed: 0, error: null });
  expect(batch.images).toHaveLength(3);
  expect(sent.map(({ body }) => (body as { n: number }).n)).toEqual([3, 1]);
  expect(sent[0]).toMatchObject({
    url: 'http://ai.test/v1/images/generations',
    headers: { Authorization: 'Bearer test-key-1' },
    body: { size: '1536x1024', prompt: 'a "cat"' },
  });
});

it('Stability: one request per image; some may fail', async () => {
  const { batch, sent } = await run(
    'stability',
    'sd3.5-large',
    (_sent, index) => (index % 2 === 0 ? image() : json({ errors: ['no luck'] }, 500)),
    { count: 4 },
  );
  expect(batch.images).toHaveLength(2);
  expect(batch.failed).toBe(2);
  expect(batch.error).toMatchObject({ detail: 'no luck', status: 500 });
  expect(sent).toHaveLength(4);
  expect(sent[0]?.url).toBe('http://ai.test/v2beta/stable-image/generate/sd3');
  const form = sent[0]?.body as FormData;
  expect([form.get('model'), form.get('aspect_ratio')]).toEqual(['sd3.5-large', '16:9']);
});

it('a wrong key is tried once', async () => {
  const { batch, sent } = await run('stability', 'core', () => json({}, 401), { count: 4 });
  expect(batch).toMatchObject({ failed: 4, error: { code: 'auth' } });
  expect(sent).toHaveLength(1);
});

it('Replicate: polls, merges extra input and downloads', async () => {
  const { batch, sent } = await run(
    'replicate',
    'owner/name',
    ({ url }, index) => {
      if (url.endsWith('/owner/name/predictions')) return json({ id: 'p1' });
      if (url.endsWith('/predictions/p1')) {
        return json(
          index < 2
            ? { status: 'processing' }
            : { status: 'succeeded', output: ['http://x.test/1.png'] },
        );
      }
      return image();
    },
    { options: { extraInput: '{"aspect_ratio":"21:9","seed":1}' } },
  );
  expect(batch.images).toHaveLength(1);
  expect(sent[0]?.body).toEqual({
    input: { prompt: 'a "cat"', aspect_ratio: '21:9', num_outputs: 1, seed: 1 },
  });
  // The key is for the provider only.
  expect(sent.at(-1)).toMatchObject({ url: 'http://x.test/1.png', headers: {} });
});

it('fal.ai: leaves the end of the model out of the request address', async () => {
  const { batch, sent } = await run('fal', 'fal-ai/flux/dev', ({ url, method }) => {
    if (method === 'POST') return json({ request_id: 'r1' });
    if (url.endsWith('/status')) return json({ status: 'COMPLETED' });
    return url.endsWith('/r1') ? json({ images: [{ url: 'http://x.test/1.png' }] }) : image();
  });
  expect(batch.images).toHaveLength(1);
  expect(sent.map(({ url }) => url)).toEqual([
    'http://ai.test/fal-ai/flux/dev',
    'http://ai.test/fal-ai/flux/requests/r1/status',
    'http://ai.test/fal-ai/flux/requests/r1',
    'http://x.test/1.png',
  ]);
});

it('fal.ai: reports a failed request', async () => {
  const { batch } = await run('fal', 'fal-ai/flux', ({ method }) =>
    method === 'POST'
      ? json({ request_id: 'r1' })
      : json({ status: 'COMPLETED', error: 'bad prompt' }),
  );
  expect(batch.error?.detail).toBe('fal.ai request failed: bad prompt');
});

it('ComfyUI: fills the workflow and collects the images', async () => {
  const inputs = { text: 'photo: {{prompt}}', width: '{{width}}', seed: '{{seed}}', cfg: 7 };
  const workflow = JSON.stringify({ '1': { class_type: 'X', inputs } });
  const files = [1, 2].map((n) => ({ filename: `${n}.png`, subfolder: '', type: 'output' }));
  const { batch, sent } = await run(
    'comfyui',
    '',
    ({ url }) => {
      if (url.endsWith('/prompt')) return json({ prompt_id: 'c1' });
      if (url.endsWith('/history/c1')) return json({ c1: { outputs: { '9': { images: files } } } });
      return image();
    },
    { count: 2, options: { workflow } },
  );
  expect(batch.images).toHaveLength(2);
  const body = sent[0]?.body as { prompt: Record<string, { inputs: Record<string, unknown> }> };
  expect(body.prompt['1']?.inputs).toMatchObject({ text: 'photo: a "cat"', width: 1344, cfg: 7 });
  expect(typeof body.prompt['1']?.inputs['seed']).toBe('number');
  expect(sent.at(-1)?.url).toBe('http://ai.test/view?filename=2.png&subfolder=&type=output');
  expect(fillWorkflow('{"a":"{{prompt}}"}', '$& {{seed}}', '1:1')).toEqual({ a: '$& {{seed}}' });
});

it('cancels the job at the provider when the user stops it', async () => {
  const { fetch, sent } = fakeFetch(({ method }) =>
    method === 'POST' ? json({ request_id: 'r1' }) : json({ status: 'IN_PROGRESS' }),
  );
  const controller = new AbortController();
  const input = { prompt: 'x', shape: '1:1', count: 1, signal: controller.signal } as const;
  const result = generateImages(fetch, provider('fal', 'fal-ai/flux'), input);
  const failed = expect(result).rejects.toMatchObject({ code: 'canceled' });
  await vi.advanceTimersByTimeAsync(5000);
  controller.abort();
  await failed;
  expect(sent.at(-1)).toMatchObject({
    ...{ method: 'PUT', url: 'http://ai.test/fal-ai/flux/requests/r1/cancel' },
  });
});

it('rejects data that is not an image, and empty answers', async () => {
  const text = await run('stability', 'core', () => new Response('hello, I am a text'));
  expect(text.batch.error?.detail).toBe('Provider returned non-image data');
  const none = await run('openai', 'm', () => json({ data: [] }));
  expect(none.batch.error?.detail).toBe('Provider returned no images');
});

it('tests a connection without generating anything', async () => {
  const check = async (type: string, status: number) => {
    const { fetch, sent } = fakeFetch(() => json({}, status));
    return { result: await testRemote(fetch, provider(type, 'fal-ai/flux/dev')), sent };
  };
  for (const type of ['openai', 'stability', 'replicate', 'comfyui', 'gemini']) {
    const { result, sent } = await check(type, 200);
    expect(result.ok).toBe(true);
    expect(sent.map(({ method }) => method)).toEqual(['GET']);
  }
  expect((await check('fal', 404)).result.ok).toBe(true);
  expect((await check('fal', 401)).result).toMatchObject({ ok: false, code: 'auth' });
});

it('the studio saves only the chosen images, once', async () => {
  vi.useRealTimers();
  const saved: { name: string; origin: MediaOrigin }[] = [];
  const { fetch } = fakeFetch(() => image());
  const studio = createImageStudio({
    registry: { getConfig: () => provider('stability', 'core') },
    media: {
      importData: (_data, name, origin) => {
        saved.push({ name, origin });
        return Promise.resolve({ name, status: 'added', item: { id: name } as MediaItem });
      },
    },
    fetch,
    onProgress: vi.fn(),
  });
  const input = {
    session: 's',
    providerId: 'p',
    prompt: 'My: cat',
    shape: '1:1',
    count: 3,
  } as const;
  const result = await studio.generate(input);
  expect(result).toMatchObject({ failed: 0, failure: null });
  expect(result.previews[0]).toMatch(/^data:image\/webp;base64,/);
  await studio.save('s', [2]);
  expect(saved).toEqual([{ name: 'My cat 3', origin: { source: 'generated', prompt: 'My: cat' } }]);
  await expect(studio.save('s', [0])).rejects.toMatchObject({ code: 'NOT_FOUND' });
});
