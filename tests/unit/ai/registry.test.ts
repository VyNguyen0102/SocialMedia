import { expect, it } from 'vitest';
import { createAiHandlers } from '../../../src/main/ai/handlers';
import { testText } from '../../../src/main/ai/llm';
import { createAiRegistry } from '../../../src/main/ai/registry';
import { AI_TYPES, validateProvider } from '../../../src/shared/ai/providers';
import type { AiKind, AiProviderInput } from '../../../src/shared/ai/types';
import { fakeFetch, json, prepare } from '../helpers/ai';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();
const KEY = 'test-key-7890';

const input = (values: Partial<AiProviderInput>): AiProviderInput => ({
  ...{ kind: 'llm', type: 'ollama', name: 'A', baseUrl: 'http://localhost:1/v1/', model: 'm' },
  ...{ options: {}, apiKey: '' },
  ...values,
});

function setup() {
  const { getDb, secrets } = prepare(openDb());
  const registry = createAiRegistry(getDb, secrets);
  const defaults = (kind: AiKind) =>
    registry.list(kind).flatMap(({ name, isDefault }) => (isDefault ? name : []));
  return { registry, secrets, getDb, defaults };
}

it('TC-1: offers the types and checks the fields', () => {
  expect(AI_TYPES.llm.map(({ label }) => label)).toEqual([
    ...['Claude', 'OpenAI', 'Gemini', 'OpenRouter', 'DeepSeek', 'Groq'],
    ...['Ollama', 'LM Studio', 'Custom'],
  ]);
  expect(AI_TYPES.llm.filter((info) => info.keyRequired)).toHaveLength(6);
  const bad = input({ type: 'openai', name: ' ', model: '', baseUrl: 'ftp://x' });
  bad.options.timeoutSec = 5;
  expect(validateProvider(bad, { takenNames: [], hasKey: false })).toEqual({
    ...{ name: 'nameRequired', model: 'modelRequired', baseUrl: 'badUrl' },
    ...{ apiKey: 'keyRequired', timeoutSec: 'badTimeout' },
  });
  expect(validateProvider(input({}), { takenNames: ['a'], hasKey: false })).toEqual({
    name: 'nameTaken',
  });
  const extra = input({ kind: 'image', type: 'fal', apiKey: 'k', options: { extraInput: '[]' } });
  expect(validateProvider(extra, { takenNames: [], hasKey: false })).toEqual({
    extraInput: 'badExtraInput',
  });
});

it('TC-3: keeps one default per kind and manages keys', () => {
  const { registry, secrets, getDb, defaults } = setup();
  const image = { kind: 'image', type: 'stability', name: 'I1', apiKey: 'k' } as const;
  registry.save(input(image));
  registry.save(input({ ...image, kind: 'video', type: 'gemini', name: 'V1' }));
  const [a, b, c] = ['A', 'B', 'C'].map((name) =>
    registry.save(input({ name, type: 'openai', apiKey: KEY })),
  ) as [string, string, string];
  // The order of creation decides, also within one millisecond.
  const stamp = getDb().prepare('UPDATE ai_providers SET created_at = ? WHERE id = ?');
  [a, b, c].forEach((id, index) => stamp.run(`2026-01-0${index + 1}`, id));

  expect(defaults('llm')).toEqual(['A']);
  registry.setDefault(b);
  expect(defaults('llm')).toEqual(['B']);

  registry.save(input({ id: b, name: 'B', type: 'openai', model: 'm2' }));
  expect(registry.getConfig(b)).toMatchObject({
    key: KEY,
    model: 'm2',
    baseUrl: 'http://localhost:1/v1',
  });
  registry.save(input({ id: b, name: 'B', type: 'openai', apiKey: 'new-key-1234' }));
  expect(registry.getDefault('llm')).toMatchObject({ id: b, key: 'new-key-1234' });

  registry.delete(b);
  expect(defaults('llm')).toEqual(['A']);
  expect(secrets.hasSecret('app', 'app', `ai-provider.${b}`)).toBe(false);
  registry.delete(a);
  registry.delete(c);
  expect(registry.getDefault('llm')).toBeNull();
  expect([...defaults('image'), ...defaults('video')]).toEqual(['I1', 'V1']);
  expect(() => registry.save(input({ name: '' }))).toThrow('invalid_config');
});

it('a saved key never goes to another server', () => {
  const { registry, secrets } = setup();
  const id = registry.save(input({ type: 'openai', apiKey: KEY }));
  const moved = input({ id, type: 'openai', baseUrl: 'http://other.test/v1' });
  expect(registry.toConfig(moved).key).toBeNull();
  expect(() => registry.save(moved)).toThrow('keyRequired');
  expect(registry.getConfig(id)).toMatchObject({ key: KEY, baseUrl: 'http://localhost:1/v1' });
  const samePlace = input({ id, type: 'openai', baseUrl: 'http://localhost:1/v2' });
  expect(registry.toConfig(samePlace).key).toBe(KEY);

  // This type works without a key, so the old one is dropped.
  registry.save({ ...moved, type: 'ollama' });
  expect(registry.getConfig(id).key).toBeNull();
  expect(secrets.hasSecret('app', 'app', `ai-provider.${id}`)).toBe(false);
});

it('TC-6: the key never reaches the window', async () => {
  const { registry } = setup();
  const answers = fakeFetch(() => json({ error: { message: `no ${KEY} and abc` } }, 401));
  const handlers = createAiHandlers(
    registry,
    (config) => testText(answers.fetch, config),
    {} as never,
    () => {},
    () => {},
  );
  const event = {} as never;
  const values = { type: 'openai', apiKey: KEY } as const;
  const saved = handlers['ai:save']?.(event, input(values)) as { value: string };
  const outputs: unknown[] = [
    saved,
    handlers['ai:save']?.(event, input({ name: 'Short', type: 'openai', apiKey: 'abc' })),
    handlers['ai:list']?.(event, { kind: 'llm' }),
    await handlers['ai:test']?.(event, input({ id: saved.value, type: 'openai' })),
    handlers['ai:save']?.(event, input({ ...values, name: '' })),
    handlers['ai:setDefault']?.(event, { id: saved.value }),
    handlers['ai:delete']?.(event, { id: saved.value }),
  ];
  const text = JSON.stringify(outputs);
  expect(text).not.toContain(KEY);
  expect(text).toContain('"maskedKey":"****7890"');
  expect(text).toContain('"maskedKey":"****"');
  expect(answers.sent[0]?.headers['Authorization']).toBe(`Bearer ${KEY}`);
});
