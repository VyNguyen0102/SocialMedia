import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import { afterEach, expect, it } from 'vitest';
import { bundledMigrations } from '../../../src/main/db/bundled-migrations';
import { migrate } from '../../../src/main/db/migrate';
import { createSampleImport, createSampleTemplate } from '../../../src/main/samples/import';
import { createSamplesService } from '../../../src/main/samples/service';
import { SAMPLE_COLUMNS, type SampleColumn } from '../../../src/shared/samples/import';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();
const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

type Row = Partial<Record<SampleColumn, string | number | Date>>;

function setup() {
  const db = openDb();
  migrate(db, bundledMigrations);
  const clock = { now: new Date(2026, 11, 30, 12) };
  const now = () => clock.now;
  const samples = createSamplesService(() => db, now);
  const importer = createSampleImport({
    samples,
    now,
    i18n: { t: ((key: string) => key) as never },
  });
  const folder = mkdtempSync(join(tmpdir(), 'smm-samples-'));
  folders.push(folder);
  const file = async (rows: Row[], columns: readonly string[] = SAMPLE_COLUMNS) => {
    const book = new ExcelJS.Workbook();
    const sheet = book.addWorksheet('Samples');
    sheet.columns = columns.map((key) => ({ header: key, key }));
    sheet.addRows(rows);
    const path = join(folder, 'samples.xlsx');
    await book.xlsx.writeFile(path);
    return path;
  };
  const check = async (rows: Row[]) => {
    const result = await importer.checkFile(await file(rows));
    if (result.status !== 'checked') throw new Error(result.code);
    return result.preview;
  };
  return { db, clock, samples, importer, folder, file, check };
}

it('reads every column, also from cells that Excel turned into days and numbers', async () => {
  const t = setup();
  const preview = await t.check([
    {
      ...{ text: 'Dòng 1\nDòng 2', platform: 'Facebook', channel: 'Shop', note: 'hay' },
      ...{ link: 'https://x.com/1', published_on: new Date(Date.UTC(2026, 0, 5)), views: 12000 },
      ...{ likes: '1.200', recorded_on: '2026-02-01', tags: 'Tết, review' },
    },
    { text: 'Short', platform: 'threads' },
  ]);
  expect(preview).toMatchObject({ added: 2, updated: 0, invalid: 0, errors: [] });
  expect(t.importer.run(preview.id)).toEqual({ added: 2, updated: 0, failed: [] });
  expect(t.samples.list().find(({ platform }) => platform === 'facebook')).toMatchObject({
    ...{ text: 'Dòng 1\nDòng 2', channel: 'Shop', note: 'hay', link: 'https://x.com/1' },
    ...{ publishedOn: '2026-01-05', tags: ['Tết', 'review'] },
    metrics: { views: 12_000, likes: 1200, comments: null, recordedOn: '2026-02-01' },
  });
  // The check is used up.
  expect(() => t.importer.run(preview.id)).toThrow('no longer open');
});

it('importing the file again updates the numbers and keeps the old ones', async () => {
  const t = setup();
  const row = { text: 'Hello', platform: 'Facebook', likes: 5 };
  t.importer.run((await t.check([row])).id);
  t.clock.now = new Date(2026, 11, 31, 12);
  // Unchanged numbers are not a new reading.
  t.importer.run((await t.check([row])).id);
  expect(t.db.prepare('SELECT COUNT(*) FROM sample_metrics').pluck().get()).toBe(1);

  const again = await t.check([
    { ...row, likes: 8 },
    { text: 'New', platform: 'Facebook' },
    { text: ' NEW ', platform: 'facebook', note: 'same as the row above' },
  ]);
  expect(again).toMatchObject({ added: 1, updated: 2 });
  expect(t.importer.run(again.id)).toEqual({ added: 1, updated: 2, failed: [] });
  expect(t.samples.list()).toHaveLength(2);
  expect(
    t.db.prepare('SELECT recorded_on, likes FROM sample_metrics ORDER BY 1').raw().all(),
  ).toEqual([
    ['2026-12-30', 5],
    ['2026-12-31', 8],
  ]);
});

it('reports each wrong cell and imports the other rows', async () => {
  const t = setup();
  const preview = await t.check([
    { platform: 'TikTok', link: 'nope', published_on: '05/01/2026', recorded_on: '2027-01-01' },
    { text: 'x', platform: 'Threads', views: 'many', likes: -1, note: 'a'.repeat(2001) },
    { text: 'Good', platform: 'Threads' },
  ]);
  expect(preview.errors.map(({ row, column, code }) => [row, column, code])).toEqual([
    [2, 'text', 'emptyText'],
    [2, 'platform', 'badPlatform'],
    [2, 'link', 'badLink'],
    [2, 'published_on', 'badDate'],
    [2, 'recorded_on', 'futureDate'],
    [3, 'views', 'badMetric'],
    [3, 'likes', 'badMetric'],
    [3, 'note', 'tooLong'],
  ]);
  expect(preview).toMatchObject({ added: 1, updated: 0, invalid: 2 });
  const report = new ExcelJS.Workbook();
  await report.xlsx.load((await t.importer.report(preview.id)) as unknown as ExcelJS.Buffer);
  expect(report.worksheets[0]?.getRow(3).getCell(13).text).toContain('views: samples.problem.badM');
  expect(t.importer.run(preview.id).added).toBe(1);
  expect(t.samples.list().map(({ text }) => text)).toEqual(['Good']);
});

it('refuses other files, and accepts its own template', async () => {
  const t = setup();
  expect(await t.importer.checkFile(await t.file([], ['text', 'platform']))).toMatchObject({
    ...{ status: 'rejected', code: 'badColumns' },
  });
  expect(await t.importer.checkFile(join(t.folder, 'x.csv'))).toEqual({
    ...{ status: 'rejected', code: 'notXlsx' },
  });
  for (const language of ['en', 'vi'] as const) {
    const book = new ExcelJS.Workbook();
    await book.xlsx.load((await createSampleTemplate(language)) as unknown as ExcelJS.Buffer);
    const path = join(t.folder, 'template.xlsx');
    await book.xlsx.writeFile(path);
    expect(await t.importer.checkFile(path)).toMatchObject({ preview: { added: 2, invalid: 0 } });
  }
});

it('imports 1000 rows quickly', async () => {
  const t = setup();
  const rows = Array.from({ length: 1000 }, (_, index) => ({
    ...{ text: `Post ${String(index)}`, platform: 'Facebook', likes: index },
  }));
  t.importer.run((await t.check(rows)).id);
  const { id } = await t.check(rows.map((row) => ({ ...row, likes: row.likes + 1 })));
  const start = performance.now();
  expect(t.importer.run(id)).toMatchObject({ updated: 1000, failed: [] });
  expect(performance.now() - start).toBeLessThan(3000);
}, 20_000);
