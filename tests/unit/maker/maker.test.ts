import { describe, expect, it, vi } from 'vitest';
import { AiError } from '../../../src/main/ai/http';
import type { GenerateRequest } from '../../../src/main/ai/llm';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createMakerHandlers } from '../../../src/main/maker/handlers';
import { createProductsRepository } from '../../../src/main/maker/products';
import { createSampleWriter } from '../../../src/main/maker/writer';
import { createPostsService } from '../../../src/main/posts/service';
import { createSamplesService } from '../../../src/main/samples/service';
import { parsePosts } from '../../../src/shared/ai/posts';
import { NO_FACTS } from '../../../src/shared/maker/product';
import { keywords, suggestSamples, type Wish } from '../../../src/shared/maker/rank';
import { buildWritePrompt, canWrite, type WriteInput } from '../../../src/shared/maker/write';
import { NO_ANALYSIS } from '../../../src/shared/samples/analysis';
import type { Rating } from '../../../src/shared/samples/result';
import type { Sample } from '../../../src/shared/samples/types';
import { useTempDb } from '../helpers/temp-db';

const sample = (id: string, change: Partial<Sample> = {}): Sample => ({
  ...{ id, platform: 'facebook', text: id, channel: '', link: '', note: '', tags: [], images: [] },
  ...{ publishedOn: null, favorite: false, metrics: null, manualResult: null, createdAt: '' },
  ...{ analysis: NO_ANALYSIS, usedCount: 0 },
  ...change,
});
const rated = (results: Record<string, 'win' | 'average' | 'lose'>) =>
  new Map<string, Rating>(
    Object.entries(results).map(([id, result]) => [id, { result, manual: true }]),
  );
const wish: Wish = { platform: 'facebook', text: '', labels: {} };
const suggest = (samples: Sample[], ratings = rated({}), change: Partial<Wish> = {}) =>
  suggestSamples(samples, ratings, { ...wish, ...change }, '2026-12-30');
const idsOf = (list: ReturnType<typeof suggest>) => list.map((item) => item.sample.id);

it('keywords are pairs of words and long words, without stop words', () => {
  expect([...keywords('Kem chống nắng và da dầu, SPF 50')]).toEqual([
    ...['kem chống', 'chống nắng', 'da dầu', 'spf 50'],
  ]);
  expect([...keywords('the sunscreen')]).toEqual(['sunscreen']);
});

describe('suggestSamples', () => {
  it('puts a fitting sample before a winner, and says why', () => {
    const fits = sample('fits', {
      text: 'Chống nắng cho da dầu',
      analysis: { ...NO_ANALYSIS, labels: { hook_type: 'hot_take' } },
      ...{ publishedOn: '2026-12-01', usedCount: 2 },
    });
    const list = suggest([sample('winner'), fits], rated({ winner: 'win' }), {
      ...{ text: 'Kem chống nắng', labels: { hook_type: 'hot_take', funnel_stage: 'TOFU' } },
    });
    expect(idsOf(list)).toEqual(['fits', 'winner']);
    expect(list.map(({ reasons }) => reasons)).toEqual([
      {
        ...{ labels: ['hook_type'], words: ['chống nắng'], samePlatform: true },
        ...{ win: false, recent: true, unused: false },
      },
      { labels: [], words: [], samePlatform: true, win: true, recent: false, unused: true },
    ]);
  });

  it('then prefers winners, recent, rarely used and newer ones', () => {
    const recent = { publishedOn: '2026-12-01' };
    const list = [
      sample('used', { ...recent, usedCount: 1 }),
      sample('old', { publishedOn: '2026-01-01' }),
      sample('fresh', recent),
      sample('newest', { publishedOn: '2026-12-20' }),
      sample('win'),
    ];
    const ratings = rated({ win: 'win' });
    expect(idsOf(suggest(list, ratings))).toEqual(['win', 'newest', 'fresh']);
    expect(idsOf(suggest(list.slice(0, 3)))).toEqual(['fresh', 'used', 'old']);
  });

  it('leaves out losers and prefers the platform', () => {
    const list = [sample('threads', { platform: 'threads' }), sample('facebook'), sample('lose')];
    expect(idsOf(suggest(list, rated({ lose: 'lose' })))).toEqual(['facebook', 'threads']);
  });
});

const product = { ...NO_FACTS, name: 'Kem A', highlights: 'SPF 50 $& {{x}}' };
const input: WriteInput = {
  ...{ product, brief: 'Trend Tết', platform: 'threads', count: 2, outline: '[Hỏi]' },
  samples: [{ text: 'Bài gốc 1\nDòng 2', skeleton: '[Kể]' }],
};

it.each(['en', 'vi'] as const)('%s: the prompt has all facts and the exact samples', (language) => {
  const prompt = buildWritePrompt(input, language);
  for (const text of [
    ...['Kem A', 'SPF 50 $& {{x}}', '<brief>\nTrend Tết\n</brief>', '- [Kể]\n- [Hỏi]', '500'],
    '<sample>\nBài gốc 1\nDòng 2\n</sample>',
  ]) {
    expect(prompt).toContain(text);
  }
  const short = buildWritePrompt(
    { ...input, brief: '', platform: 'facebook', samples: [], outline: '' },
    language,
  );
  expect(short).not.toMatch(/<sample>\n|<brief>\n|<outlines>\n|500/);
});

it('canWrite', () => {
  expect(canWrite(input)).toBe(true);
  expect(canWrite({ ...input, samples: [] })).toBe(true);
  for (const change of [
    { samples: [], outline: ' ' },
    { product: NO_FACTS },
    { count: 0 },
    { count: 6 },
    { count: 1.5 },
    { brief: 'a'.repeat(1001) },
    { samples: Array.from({ length: 4 }, () => ({ text: 'a', skeleton: '' })) },
  ]) {
    expect(canWrite({ ...input, ...change })).toBe(false);
  }
});

it('parsePosts accepts line breaks that are not escaped', () => {
  expect(parsePosts('```json\n[{"text": "Một\n\nHai \\"ba\\""}]\n```', 5)).toMatchObject([
    { text: 'Một\n\nHai "ba"' },
  ]);
});

describe('createSampleWriter', () => {
  const setup = (...answers: (string | Error)[]) => {
    const generate = vi.fn((_request: GenerateRequest) => {
      const answer = answers.shift() ?? '';
      return answer instanceof Error
        ? Promise.reject(answer)
        : Promise.resolve({ text: answer, model: 'm' });
    });
    return { generate, write: createSampleWriter({ generate, getLanguage: () => 'vi' }) };
  };

  it('returns at most the wanted number, after a second try if needed', async () => {
    const t = setup('Hmm', '[{"text":"a"},{"text":"b"},{"text":"c"}]');
    expect(await t.write(input)).toEqual({ ok: true, texts: ['a', 'b'] });
    expect(t.generate.mock.calls[1]?.[0].followUp).toMatchObject([{ text: 'Hmm' }, {}]);
    expect(await setup('a', 'b').write(input)).toMatchObject({ code: 'bad_response' });
  });

  it('describes errors of the provider and refuses invalid input', async () => {
    const failed = setup(new AiError('auth', 'Wrong key', 401));
    expect(await failed.write(input)).toMatchObject({ ok: false, code: 'auth' });
    const t = setup();
    await expect(t.write({ ...input, count: 99 })).rejects.toThrow();
    expect(t.generate).not.toHaveBeenCalled();
  });
});

describe('saved', () => {
  const { openDb } = useTempDb();
  const setup = () => {
    const db = openDb();
    migrate(db, bundledMigrations);
    const getDb = () => db;
    const samples = createSamplesService(getDb);
    const posts = createPostsService({
      ...{ getDb, accounts: { get: vi.fn() }, media: { get: vi.fn() } },
    });
    const products = createProductsRepository(getDb);
    const handlers = createMakerHandlers({
      ...{ products, posts, write: vi.fn(), review: vi.fn() },
      ...{ onProductsChanged: vi.fn(), onPostsCreated: vi.fn() },
    });
    const addSample = (text: string): string =>
      samples.save(
        {
          ...{ id: null, platform: 'facebook', text, channel: '', link: '', publishedOn: null },
          ...{ note: '', tags: [], imageIds: [], recordedOn: null, manualResult: null },
          ...{ analysis: NO_ANALYSIS },
          metrics: { views: null, likes: null, comments: null, shares: null },
        },
        false,
      ).id;
    const saveDrafts = handlers['maker:saveDrafts'] as unknown as (
      event: null,
      drafts: object[],
    ) => unknown;
    return { db, samples, posts, products, addSample, save: (d: object[]) => saveDrafts(null, d) };
  };

  it('products are kept, changed and deleted', () => {
    const { products } = setup();
    const id = products.save({ id: null, ...product, name: ' Kem A ' });
    products.save({ id: null, ...NO_FACTS, name: 'B' });
    expect(products.save({ id, ...product, offer: 'Freeship' })).toBe(id);
    expect(products.list().find((item) => item.id === id)).toEqual({
      ...{ id, ...product, offer: 'Freeship' },
    });
    expect(() => products.save({ id: null, ...NO_FACTS })).toThrow('not valid');
    expect(() => products.save({ id: 'gone', ...product })).toThrow('not found');
    products.delete(id);
    expect(products.list().map(({ name }) => name)).toEqual(['B']);
  });

  it('drafts remember their samples, and samples count their posts', () => {
    const t = setup();
    const [a, b] = [t.addSample('a'), t.addSample('b')];
    const used = () => t.samples.list().map(({ text, usedCount }) => [text, usedCount]);
    expect(
      t.save([
        { text: 'One', sampleIds: [a, b, 'gone'], byAi: true },
        { text: 'Two', sampleIds: [a, a], byAi: false },
      ]),
    ).toMatchObject({ ok: true });
    expect(new Map(used() as [string, number][])).toEqual(
      new Map([
        ['a', 2],
        ['b', 1],
      ]),
    );
    expect(t.db.prepare('SELECT DISTINCT source FROM posts').pluck().all()).toEqual(['llm']);
    const two = t.posts.list().find(({ text }) => text === 'Two');
    expect(two?.targets).toEqual([]);
    t.posts.delete(two?.id ?? '', false);
    expect(new Map(used() as [string, number][]).get('a')).toBe(1);
    // Posts stay when their sample is deleted.
    t.samples.delete(a);
    expect(t.posts.list()).toHaveLength(1);
  });

  it('saves no draft if one of them is empty', () => {
    const t = setup();
    const drafts = [
      { text: 'One', sampleIds: [], byAi: false },
      { text: ' ', sampleIds: [], byAi: false },
    ];
    expect(t.save(drafts)).toMatchObject({ ok: false, error: { code: 'INVALID_POST' } });
    expect(t.posts.list()).toEqual([]);
  });
});
