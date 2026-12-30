import { afterEach, describe, expect, it, vi } from 'vitest';
import { AiError } from '../../../src/main/ai/http';
import { generateText, testText } from '../../../src/main/ai/llm';
import { config, fakeFetch, json, type Answer } from '../helpers/ai';

const KEY = 'test-key-7890';
const chat = (content: string, extra = {}) =>
  json({ model: 'real', choices: [{ message: { content }, finish_reason: 'stop' }], ...extra });
const claude = config({ type: 'claude', key: KEY });
const gemini = config({ type: 'gemini', key: KEY, baseUrl: 'http://ai.test/v1beta/' });

afterEach(() => void vi.useRealTimers());

async function failure(answer: () => Answer, provider = config({ key: KEY })) {
  const err: unknown = await generateText(fakeFetch(answer).fetch, provider, { prompt: 'x' }).catch(
    (caught: unknown) => caught,
  );
  expect(err).toBeInstanceOf(AiError);
  return err as AiError;
}

describe('TC-4: Claude and Gemini', () => {
  it('sends the request of the Messages API and joins text blocks', async () => {
    const { fetch, sent } = fakeFetch(() =>
      json({
        model: 'claude-x',
        content: [{ type: 'thinking' }, { type: 'text', text: 'a' }, { type: 'text', text: 'b' }],
      }),
    );
    expect(await generateText(fetch, claude, { prompt: 'hi', system: 's', json: true })).toEqual({
      ...{ text: 'ab', model: 'claude-x' },
    });
    expect(sent[0]).toMatchObject({ method: 'POST', url: 'http://ai.test/v1/messages' });
    expect(sent[0]?.headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-version': '2023-06-01' });
    expect(sent[0]?.body).toEqual({
      ...{ model: 'm1', max_tokens: 1024, system: 's\n\nRespond with valid JSON only.' },
      messages: [{ role: 'user', content: 'hi' }],
    });
  });

  it('sends the Gemini request without the key in the address', async () => {
    const { fetch, sent } = fakeFetch(() =>
      json({ candidates: [{ content: { parts: [{ text: 'a' }, { text: 'b' }] } }] }),
    );
    const input = { prompt: 'hi', system: 's', maxTokens: 9, temperature: 0.5, json: true };
    expect((await generateText(fetch, gemini, input)).text).toBe('ab');
    expect(sent[0]?.url).toBe('http://ai.test/v1beta/models/m1:generateContent');
    expect(sent[0]?.headers).toMatchObject({ 'x-goog-api-key': KEY });
    expect(sent[0]?.body).toEqual({
      systemInstruction: { parts: [{ text: 's' }] },
      contents: [{ role: 'user', parts: [{ text: 'hi' }] }],
      generationConfig: {
        ...{ maxOutputTokens: 9, temperature: 0.5, responseMimeType: 'application/json' },
      },
    });
  });

  it('reports blocked and empty answers', async () => {
    const blocked = await failure(() => json({ promptFeedback: { blockReason: 'OTHER' } }), gemini);
    expect(blocked).toMatchObject({ code: 'blocked', detail: 'OTHER' });
    const safety = await failure(() => json({ candidates: [{ finishReason: 'SAFETY' }] }), gemini);
    expect(safety).toMatchObject({ code: 'blocked', detail: 'SAFETY' });
    const empty = await failure(() => json({ content: [{ type: 'text', text: ' ' }] }), claude);
    expect(empty.code).toBe('bad_response');
    expect((await failure(() => new Response('{'), claude)).code).toBe('bad_response');
    expect((await failure(() => json({}), claude)).code).toBe('bad_response');
  });
});

describe('TC-5: OpenAI and compatible servers', () => {
  it.each([
    ['openai', 'max_completion_tokens', true],
    ['groq', 'max_tokens', true],
    ['ollama', 'max_tokens', false],
    ['custom', 'max_tokens', false],
  ])('%s sends its fields', async (type, limit, jsonMode) => {
    const { fetch, sent } = fakeFetch(() => chat('ok'));
    const key = jsonMode ? KEY : null;
    await generateText(fetch, config({ type, key }), { prompt: 'hi', json: true });
    expect(sent[0]?.url).toBe('http://ai.test/v1/chat/completions');
    expect(sent[0]?.headers['Authorization']).toBe(jsonMode ? `Bearer ${KEY}` : undefined);
    const body = sent[0]?.body as { messages: { role: string }[] };
    expect(body).toMatchObject({ [limit]: 1024 });
    expect('response_format' in body).toBe(jsonMode);
    expect(body.messages.map(({ role }) => role)).toEqual(jsonMode ? ['user'] : ['system', 'user']);
  });

  it.each([
    [401, 'auth'],
    [404, 'not_found'],
    [429, 'rate_limited'],
    [500, 'http'],
  ])('maps HTTP %i and hides the key', async (status, code) => {
    const err = await failure(() => json({ error: { message: `bad ${KEY}` } }, status));
    expect(err).toMatchObject({ code, status, detail: 'bad ****7890' });
    expect(err.message).toBe(`HTTP ${status}: bad ****7890`);
  });

  it('AC-10: stops at the time limit', async () => {
    vi.useFakeTimers();
    const pending = failure(() => 'never', config({ options: { timeoutSec: 30 } }));
    let done = false;
    void pending.then(() => (done = true));
    await vi.advanceTimersByTimeAsync(29_900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(100);
    expect((await pending).message).toBe('Timed out after 30 s');
  });
});

describe('TC-2: test connection', () => {
  const run = (answer: () => Answer, provider = config({ key: KEY })) =>
    testText(fakeFetch(answer).fetch, provider);

  it('sends a short request and names the model', async () => {
    const { fetch, sent } = fakeFetch(() => chat('pong'));
    expect(await testText(fetch, config({}))).toEqual({ ok: true, model: 'real' });
    expect(sent[0]?.body).toMatchObject({ model: 'm1', max_completion_tokens: 16 });
    expect(await run(() => chat('pong', { model: undefined }))).toEqual({ ok: true, model: 'm1' });
  });

  it('accepts a thinking model that used up the 16 tokens', async () => {
    const answer = () =>
      json({ model: 'c', content: [{ type: 'thinking' }], stop_reason: 'max_tokens' });
    expect(await run(answer, claude)).toEqual({ ok: true, model: 'c' });
  });

  it('describes failures', async () => {
    expect(await run(() => new Error('ECONNREFUSED'))).toMatchObject({
      ok: false,
      code: 'network',
    });
    expect(await run(() => chat(''))).toMatchObject({ code: 'bad_response' });
    const { fetch, sent } = fakeFetch(() => chat('x'));
    expect(await testText(fetch, config({ baseUrl: 'not a url' }))).toMatchObject({
      code: 'invalid_config',
    });
    expect(sent).toHaveLength(0);
    vi.useFakeTimers();
    const pending = run(() => 'never');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(await pending).toMatchObject({ code: 'timeout', detail: '30' });
  });
});
