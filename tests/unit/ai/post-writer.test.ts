import { expect, it, vi } from 'vitest';
import { AiError } from '../../../src/main/ai/http';
import type { GenerateRequest } from '../../../src/main/ai/llm';
import { cleanText, createPostWriter } from '../../../src/main/ai/post-writer';
import { parsePosts } from '../../../src/shared/ai/posts';
import { createPromptsRepository } from '../../../src/main/ai/prompts';
import { runLimited } from '../../../src/shared/ai/generate';
import { builtInPrompts, mediaPrompt, renderPrompt } from '../../../src/shared/ai/prompts';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();
const list = (count: number) =>
  JSON.stringify(Array.from({ length: count }, (_, index) => ({ text: `Post ${index}` })));

function setup() {
  const db = openDb();
  const base = setupPosts(db);
  const prompts = createPromptsRepository(() => db);
  const requests: GenerateRequest[] = [];
  const answers: (string | Error)[] = [];
  const writer = createPostWriter({
    ...{ ...base, prompts, getLanguage: () => 'en', warn: () => {} },
    generate: (request) => {
      requests.push(request);
      const answer = answers.shift() ?? '';
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ text: answer, model: 'm' });
    },
  });
  const write = (values = {}) =>
    writer.writePosts({
      ...{ templateId: 'post.en', topic: 'coffee', tone: 'friendly', language: 'English' },
      ...{ count: 5, accountIds: [], ...values },
    });
  return { ...base, db, prompts, writer, write, requests, answers };
}

it('SOC-17 TC-1, 2, 6: templates are checked, edited and reset', () => {
  const { prompts } = setup();
  const original = prompts.get('post.en').body;
  prompts.save({ id: 'post.en', name: '', body: 'About {{ topic }}' });
  expect(prompts.get('post.en')).toMatchObject({ body: 'About {{ topic }}', edited: true });
  prompts.reset('post.en');
  expect(prompts.get('post.en').body).toBe(original);
  expect(() => prompts.delete('post.en')).toThrow();

  const id = prompts.save({ id: null, name: 'Promo', body: 'x' });
  expect(() => prompts.save({ id: null, name: 'promo', body: 'x' })).toThrow('nameTaken');
  expect(() => prompts.save({ id, name: 'Promo', body: '{{account_name}}' })).toThrow(
    'account_name',
  );
  prompts.delete(id);
  expect(prompts.list()).toHaveLength(builtInPrompts().length);
});

it('SOC-17 TC-7: fills in variables once', () => {
  const values = { topic: '{{language}} $& tips', language: 'English' };
  expect(renderPrompt('About {{topic}} in {{ language }}', values)).toBe(
    'About {{language}} $& tips in English',
  );
});

it('SOC-22: media prompts cut long texts and work without a template', () => {
  expect(mediaPrompt('{{post_text}}/{{style}}/{{other}}', 'Latte', 'warm').prompt).toBe(
    'Latte/warm/',
  );
  expect(mediaPrompt('', '😀'.repeat(1001), '')).toEqual({ prompt: '😀'.repeat(1000), cut: true });
});

it('SOC-17 TC-3: creates drafts with their targets', async () => {
  const t = setup();
  const accountIds = [t.account('A'), t.account('B')];
  t.answers.push(list(3));
  expect(await t.write({ count: 3, accountIds })).toEqual({ ok: true, created: 3 });
  expect(t.requests[0]?.prompt).toContain('coffee');
  expect(t.requests[0]).toMatchObject({ maxTokens: 8192 });
  expect(t.posts.list().map(({ targets }) => targets.length)).toEqual([2, 2, 2]);
  expect(t.all("SELECT 1 FROM posts WHERE source = 'llm'")).toHaveLength(3);
});

it('SOC-17 TC-8, 9, 10: reads answers with prose, fences and bad items', () => {
  const fenced = 'Here [as asked]:\n```json\n["a", {"text":"b ]","link":"https://x.co"}]\n```';
  expect(parsePosts(fenced, 3)).toEqual([
    { text: 'a', link: '' },
    { text: 'b ]', link: 'https://x.co' },
  ]);
  expect(parsePosts(list(8), 5)).toHaveLength(5);
  const mixed = [
    ...[{ text: ' ' }, { text: 'x'.repeat(63_207) }, { text: 'c', link: 'ftp://x' }],
    ...[{ text: 'ok' }, 'fine'],
  ];
  expect(parsePosts(JSON.stringify(mixed), 5).map(({ text }) => text)).toEqual(['ok', 'fine']);
  expect(parsePosts('[]', 5)).toEqual([]);
  expect(parsePosts('[{"text":"cut', 5)).toEqual([]);
});

it('SOC-17 TC-4, 11: asks once more for bad answers, never after an error', async () => {
  const t = setup();
  t.answers.push('sorry', 'no');
  expect(await t.write()).toMatchObject({ ok: false, raw: 'no' });
  expect(t.requests).toHaveLength(2);
  expect(t.requests[1]?.followUp?.[0]).toEqual({ role: 'assistant', text: 'sorry' });
  expect(t.requests[1]?.followUp?.[1]?.text).toContain('array of 5 objects');
  t.answers.push(new AiError('rate_limited', 'slow down', 429));
  expect(await t.write()).toMatchObject({ ok: false, code: 'rate_limited', status: 429 });
  expect(t.requests).toHaveLength(3);
  expect(t.posts.list()).toHaveLength(0);
});

it('SOC-17 TC-12, 14: writes all or nothing, and one request at a time', async () => {
  const t = setup();
  t.answers.push(list(2), list(2));
  await expect(t.write({ accountIds: [t.account('A'), 'gone'] })).rejects.toThrow();
  expect(t.posts.list()).toHaveLength(0);
  const first = t.write({ count: 2 });
  await expect(t.write()).rejects.toMatchObject({ code: 'AI_BUSY' });
  expect(await first).toMatchObject({ created: 2 });
});

it('SOC-18 TC-3, 9: writes a variation for an account', async () => {
  const t = setup();
  const id = t.account('Shop A');
  t.answers.push('"Hi there"', 'Hello', '""', new AiError('timeout', '60'));
  expect(await t.writer.writeVariation('Hello', id)).toEqual({ ok: true, text: 'Hi there' });
  expect(t.requests[0]?.prompt).toMatch(/Facebook account "Shop A"[\s\S]*Hello/);
  expect(await t.writer.writeVariation('Hello ', id)).toEqual({ ok: false, unchanged: true });
  expect(await t.writer.writeVariation('Hello', id)).toEqual({ ok: false, unchanged: true });
  expect(await t.writer.writeVariation('Hello', id)).toMatchObject({ code: 'timeout' });
  expect(cleanText('```text\n“A”\n```')).toBe('A');
  expect(cleanText('"Yes" or "no"')).toBe('"Yes" or "no"');
});

it('SOC-18 TC-11: runs at most 3 tasks at once', async () => {
  let active = 0;
  let most = 0;
  const task = vi.fn(async () => {
    most = Math.max(most, ++active);
    await new Promise((done) => setTimeout(done, 5));
    active--;
  });
  await runLimited([1, 2, 3, 4, 5, 6], 3, task);
  expect(task).toHaveBeenCalledTimes(6);
  expect(most).toBe(3);
});
