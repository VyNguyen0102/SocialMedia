import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { NO_ANALYSIS } from '../../../src/shared/samples/analysis';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createSamplesHandlers } from '../../../src/main/samples/handlers';
import { createSamplesService } from '../../../src/main/samples/service';
import type { SampleInput } from '../../../src/shared/samples/types';
import { useTempDb } from '../helpers/temp-db';

const { openDb, tempPath } = useTempDb();
const none = { views: null, likes: null, comments: null, shares: null };

function setup(path = tempPath()) {
  const db = openDb(path);
  migrate(db, bundledMigrations);
  const clock = { now: new Date(2026, 11, 30, 12) };
  const samples = createSamplesService(
    () => db,
    () => clock.now,
  );
  const save = (input: Partial<SampleInput>, merge = false) =>
    samples.save(
      {
        ...{ id: null, platform: 'facebook', text: 'Hello', channel: '', link: '' },
        ...{ publishedOn: null, note: '', tags: [], imageIds: [], metrics: none },
        ...{ recordedOn: null, manualResult: null, analysis: NO_ANALYSIS },
        ...input,
      },
      merge,
    );
  const addMedia = (kind: 'image' | 'video') => {
    const id = randomUUID();
    db.prepare(
      `INSERT INTO media (id, kind, file_path, sha256, mime, width, height, size, source, original_name, created_at)
       VALUES (?, ?, ?, ?, '', 1, 1, 1, 'upload', 'a.png', '')`,
    ).run(id, kind, id, id);
    return id;
  };
  const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();
  return { path, db, clock, samples, save, addMedia, count };
}

describe('samples', () => {
  it('stay in the library after a restart', () => {
    const t = setup();
    const image = t.addMedia('image');
    const metrics = { ...none, views: 1200, likes: 0 };
    const { id } = t.save({
      ...{ text: ' Dòng 1\nDòng 2 ', channel: ' Shop ', link: 'https://x.com/1' },
      ...{ publishedOn: '2026-12-01', note: 'hay', tags: ['Tết', 'tết', ' '], metrics },
      imageIds: [image, t.addMedia('video'), 'deleted'],
    });
    t.samples.setFavorite(id, true);
    t.save({ text: 'Newer' });
    t.db.close();

    const [newer, sample] = setup(t.path).samples.list();
    expect(newer?.text).toBe('Newer');
    expect(sample).toMatchObject({
      ...{ id, text: 'Dòng 1\nDòng 2', channel: 'Shop', link: 'https://x.com/1', note: 'hay' },
      ...{ publishedOn: '2026-12-01', favorite: true, tags: ['Tết'] },
      images: [{ id: image, name: 'a.png', sha256: image }],
      metrics: { ...metrics, recordedOn: '2026-12-30' },
    });
  });

  it('are kept once per platform, whatever the spaces and upper case', () => {
    const t = setup();
    const first = t.save({ text: 'Mua  ngay\nhôm nay' });
    expect(t.save({ text: ' MUA ngay hôm nay' })).toEqual({ status: 'duplicate', id: first.id });
    expect(t.save({ text: 'Mua ngay hôm nay', platform: 'threads' }).status).toBe('saved');
    expect(t.samples.list()).toHaveLength(2);
    // The sample itself is not its own duplicate.
    expect(t.save({ id: first.id, text: 'Mua ngay hôm nay!' }).status).toBe('saved');
    expect(t.save({ id: first.id, text: 'Mua ngay hôm nay!', note: 'x' }).status).toBe('saved');
  });

  it('never merge when an existing sample is edited into another one', () => {
    const t = setup();
    const a = t.save({ text: 'A', note: 'keep' });
    const b = t.save({ text: 'B' });
    expect(t.save({ id: b.id, text: 'A' }, true)).toEqual({ status: 'duplicate', id: a.id });
    expect(t.samples.list().map(({ text, note }) => [text, note])).toEqual([
      ['B', ''],
      ['A', 'keep'],
    ]);
  });

  it('merging adds details and keeps what the new input leaves empty', () => {
    const t = setup();
    const [one, two] = [t.addMedia('image'), t.addMedia('image')];
    const metrics = { ...none, likes: 5 };
    const { id } = t.save({ channel: 'Shop', note: 'old', tags: ['a'], imageIds: [one], metrics });
    t.samples.setFavorite(id, true);
    expect(t.save({ note: 'new', tags: ['A', 'b'], imageIds: [two] }, true)).toEqual({
      ...{ status: 'saved', id },
    });
    expect(t.samples.list()).toMatchObject([
      {
        ...{ id, channel: 'Shop', note: 'new', tags: ['a', 'b'], favorite: true },
        ...{ images: [{ id: one }, { id: two }], metrics },
      },
    ]);
  });

  it('keep one reading per day, and only when the numbers change', () => {
    const t = setup();
    const { id } = t.save({ metrics: { ...none, likes: 5 } });
    t.save({ id, metrics: { ...none, likes: 6 } });
    t.clock.now = new Date(2026, 11, 31, 12);
    t.save({ id, metrics: { ...none, likes: 6 }, note: 'x' });
    expect(t.samples.list()[0]?.metrics).toMatchObject({ likes: 6, recordedOn: '2026-12-30' });
    t.save({ id, metrics: { ...none, likes: 9 } });
    expect(t.samples.list()[0]?.metrics).toMatchObject({ likes: 9, recordedOn: '2026-12-31' });
    expect(t.count('sample_metrics')).toBe(2);
    t.save({ id });
    expect(t.samples.list()[0]?.metrics).toBeNull();
  });

  it('keep a reading of an earlier day without replacing the latest one', () => {
    const t = setup();
    const { id } = t.save({ metrics: { ...none, likes: 9 } });
    t.save({ metrics: { ...none, likes: 4 }, recordedOn: '2026-12-01' }, true);
    expect(t.samples.list()[0]?.metrics).toMatchObject({ likes: 9, recordedOn: '2026-12-30' });
    expect(t.count('sample_metrics')).toBe(2);
    // A day without numbers is not a reading.
    t.save({ recordedOn: '2026-12-02' }, true);
    expect(t.count('sample_metrics')).toBe(2);
    expect(t.samples.findSame('facebook', ' hello')).toBe(id);
  });

  it('keep the result set by the user until it is cleared in the form', () => {
    const t = setup();
    const { id } = t.save({ manualResult: 'win' });
    t.save({ note: 'x' }, true);
    expect(t.samples.list()).toMatchObject([{ manualResult: 'win', note: 'x' }]);
    t.save({ id });
    expect(t.samples.list()).toMatchObject([{ manualResult: null }]);
  });

  it('keep their analysis, and a merge only adds to it', () => {
    const t = setup();
    const labels = { funnel_stage: 'TOFU', hook_type: 'hot_take' };
    const analysis = { labels, quotes: { funnel_stage: 'hel' }, skeleton: ' [A] + [B] ' };
    const { id } = t.save({ analysis });
    const saved = { ...analysis, skeleton: '[A] + [B]' };
    expect(t.samples.list()[0]?.analysis).toEqual(saved);
    // An import knows nothing about it.
    t.save({ note: 'x' }, true);
    expect(t.samples.list()[0]?.analysis).toEqual(saved);
    // The old quote was about the old value.
    t.save({ analysis: { ...NO_ANALYSIS, labels: { funnel_stage: 'BOFU' } } }, true);
    expect(t.samples.list()[0]?.analysis).toEqual({
      ...{ labels: { ...labels, funnel_stage: 'BOFU' }, quotes: {}, skeleton: '[A] + [B]' },
    });
    t.samples.saveAnalysis(id, NO_ANALYSIS);
    expect(t.samples.list()[0]?.analysis).toEqual(NO_ANALYSIS);
    for (const wrong of [
      { ...NO_ANALYSIS, labels: { hook_type: 'invented' } },
      { ...NO_ANALYSIS, labels: { toString: 'x' } as object },
      { ...NO_ANALYSIS, quotes: { funnel_stage: 'never said' } },
      { ...NO_ANALYSIS, skeleton: 'a'.repeat(1001) },
    ]) {
      expect(() => t.samples.saveAnalysis(id, wrong)).toThrow();
      expect(() => t.save({ id, analysis: wrong })).toThrow();
    }
    expect(() => t.samples.saveAnalysis('gone', NO_ANALYSIS)).toThrow('not found');
  });

  it('refuse invalid input and unknown ids', () => {
    const t = setup();
    expect(() => t.save({ text: ' ' })).toThrow('emptyText');
    expect(() => t.save({ id: 'nope' })).toThrow('Sample not found');
    expect(() => t.samples.setFavorite('nope', true)).toThrow('Sample not found');
    expect(t.count('samples')).toBe(0);
  });

  it('deleting removes everything but the image, and deleting the image keeps the sample', () => {
    const t = setup();
    const image = t.addMedia('image');
    const input = { tags: ['a'], imageIds: [image], metrics: { ...none, likes: 1 } };
    const { id } = t.save(input);
    expect(t.samples.textsWithMedia(image)).toEqual(['Hello']);
    t.samples.delete(id);
    for (const table of ['samples', 'sample_tags', 'sample_media', 'sample_metrics']) {
      expect(t.count(table)).toBe(0);
    }
    expect(t.count('media')).toBe(1);
    t.save(input);
    t.db.prepare('DELETE FROM media').run();
    expect(t.samples.list()).toMatchObject([{ text: 'Hello', images: [] }]);
  });
});

it('opens only saved web links', async () => {
  const t = setup();
  const open = vi.fn(() => Promise.resolve());
  const openLink = createSamplesHandlers({
    ...{ samples: t.samples, importer: {} as never, analyzer: {} as never, openExternal: open },
    ...{ chooseFile: vi.fn(), chooseTarget: vi.fn(), getLanguage: () => 'en' as const },
    ...{ readPost: vi.fn(), onChanged: () => undefined },
  })['samples:openLink'];
  const run = (id: string) => openLink?.({} as never, { id });
  expect(await run(t.save({ text: 'a', link: 'https://x.com/1' }).id)).toMatchObject({ ok: true });
  expect(await run(t.save({ text: 'b' }).id)).toMatchObject({ ok: false });
  expect(open.mock.calls).toEqual([['https://x.com/1']]);
});
