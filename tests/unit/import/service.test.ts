import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import ExcelJS from 'exceljs';
import sharp from 'sharp';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTagsRepository } from '../../../src/main/accounts/tags-repository';
import { createImportService } from '../../../src/main/import/service';
import { createTemplate, readWorkbook } from '../../../src/main/import/workbook';
import { createMediaService } from '../../../src/main/media/service';
import { createPostsService } from '../../../src/main/posts/service';
import { createI18n } from '../../../src/shared/i18n';
import { IMPORT_COLUMNS } from '../../../src/shared/import/columns';
import { setupPosts } from '../helpers/posts';
import { useTempDb } from '../helpers/temp-db';

const { openDb } = useTempDb();
const folder = mkdtempSync(join(tmpdir(), 'smm-import-test-'));
let png: Buffer;
beforeAll(async () => {
  const image = { width: 4, height: 4, channels: 3, background: '#f00' } as const;
  png = await sharp({ create: image }).png().toBuffer();
  writeFileSync(join(folder, 'photo.png'), png);
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

type Cells = (string | Date)[];

async function saveBook(rows: Cells[], header: string[] = [...IMPORT_COLUMNS]): Promise<string> {
  const book = new ExcelJS.Workbook();
  book.addWorksheet('Posts').addRows([header, ...rows]);
  const path = join(folder, `${rows.length}-${Math.random()}.xlsx`);
  await book.xlsx.writeFile(path);
  return path;
}

async function readRows(data: Buffer): Promise<string[][]> {
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(data as unknown as ExcelJS.Buffer);
  const rows: string[][] = [];
  book.getWorksheet('Posts')?.eachRow((row) => {
    rows.push(Array.from({ length: 6 }, (_, index) => row.getCell(index + 1).text));
  });
  return rows;
}

function setup() {
  const db = openDb();
  const base = setupPosts(db);
  const getDb = () => db;
  const tags = createTagsRepository(getDb);
  const media = createMediaService({ getDb, folder: join(folder, `lib-${Math.random()}`) });
  const posts = createPostsService({ getDb, accounts: base.accounts, media });
  const service = createImportService({
    ...{ ...base, tags, media, posts, now: () => base.clock.now },
    i18n: { t: createI18n({ lng: 'en' }).t },
    fetch: (url) =>
      Promise.resolve(
        url.endsWith('missing.png')
          ? new Response('', { status: 404 })
          : new Response(new Uint8Array(png)),
      ),
  });
  const shop = base.account('Shop A');
  const cafe = base.account('Cà phê');
  base.accounts.setTag(cafe, tags.create({ name: 'Food' }).id, true);
  tags.create({ name: 'Empty' });
  return { ...base, posts, service, shop, cafe };
}

it('TC-1: the template can be read back', async () => {
  const rows = await readWorkbook(await createTemplate('en'));
  expect(rows).toHaveLength(2);
  expect((await readRows(await createTemplate('vi')))[0]?.slice(0, 5)).toEqual([...IMPORT_COLUMNS]);
});

it('TC-2, 3: reports the errors of each row', async () => {
  const { service } = setup();
  const check = await service.checkFile(
    await saveBook([
      ['Fine', '', '', '#food|shop a', ''],
      ['', '', '', '', ''],
      ['', '', '', 'Shop A', ''],
      ['a', 'nope', 'gone.png', 'Nobody|#none|#Empty', ''],
      ['a', '', '', 'Shop A', '2027-02-30 10:00'],
      ['a', '', '', 'Shop A', '2020-01-01 10:00'],
      ['a', '', '', '', '2030-01-01 10:00'],
    ]),
  );
  if (check.status !== 'checked') throw new Error(check.code);
  expect(check.preview).toMatchObject({ valid: 1, invalid: 5 });
  expect(check.preview.errors.map(({ row, column, code }) => `${row} ${column} ${code}`)).toEqual([
    '4 text EMPTY_POST',
    ...['5 accounts accountUnknown', '5 accounts tagUnknown', '5 accounts tagEmpty'],
    ...['5 media mediaMissing', '5 link INVALID_LINK'],
    '6 schedule_time badTime',
    '7 schedule_time pastTime',
    '8 schedule_time timeNeedsAccount',
  ]);
  const report = await readRows(await service.report(check.preview.id));
  expect(report).toHaveLength(7);
  expect(report[0]?.[5]).toBe('errors');
  expect(report[1]?.[5]).toBe('');
  expect(report[3]?.[5]).toContain('media: File not found: gone.png');
});

it('rejects a text over the limit of Facebook', () => {
  const { service } = setup();
  const answer = `${IMPORT_COLUMNS.join('\t')}\n${'x'.repeat(63_207)}\t\t\tShop A\t`;
  expect(service.checkAnswer(answer)).toMatchObject({
    preview: { errors: [{ column: 'text', code: 'TEXT_TOO_LONG' }] },
  });
});

it('TC-4, 6: imports drafts, media and scheduled posts once', async () => {
  const t = setup();
  // Excel stores dates without a time zone.
  const time = new Date(Date.UTC(2027, 0, 11, 9, 0));
  const check = await t.service.checkFile(
    await saveBook([
      ['One', '', 'photo.png', '#Food|Shop A', ''],
      ['Two', '', 'https://x.test/a%20b.png', '', ''],
      ['Three', '', '', 'Shop A', time],
      ['Four', '', '', 'Shop A', '2027-01-11 09:05'],
      ['Five', '', 'https://x.test/missing.png', '', ''],
    ]),
  );
  if (check.status !== 'checked') throw new Error(check.code);
  const outcome = await t.service.run(check.preview.id);
  expect(outcome).toMatchObject({ created: 4, scheduled: 1, notScheduled: 1 });
  expect(outcome.failed).toMatchObject([{ row: 6 }]);
  const posts = new Map(t.posts.list().map((post) => [post.text, post]));
  expect(
    posts
      .get('One')
      ?.targets.map(({ accountId }) => accountId)
      .sort(),
  ).toEqual([t.shop, t.cafe].sort());
  expect(posts.get('One')?.media).toHaveLength(1);
  expect(posts.get('Two')?.media).toHaveLength(1);
  expect(posts.get('Three')?.targets[0]).toMatchObject({
    ...{ status: 'scheduled', scheduledAt: new Date(2027, 0, 11, 9, 0).toISOString() },
  });
  expect(posts.get('Four')?.targets[0]?.status).toBe('draft');
  expect(t.all("SELECT 1 FROM posts WHERE source = 'excel'")).toHaveLength(4);
  await expect(t.service.run(check.preview.id)).rejects.toMatchObject({ code: 'NOT_FOUND' });
});

it('TC-5: rejects other files', async () => {
  const { service } = setup();
  const columns = IMPORT_COLUMNS.filter((name) => name !== 'accounts');
  expect(await service.checkFile(await saveBook([['a']], columns))).toMatchObject({
    ...{ code: 'badColumns', missing: ['accounts'] },
  });
  const word = join(folder, 'a.docx');
  writeFileSync(word, 'x');
  expect(await service.checkFile(word)).toMatchObject({ code: 'notXlsx' });
  const fake = join(folder, 'fake.xlsx');
  writeFileSync(fake, 'x');
  expect(await service.checkFile(fake)).toMatchObject({ code: 'notXlsx' });
  const many = Array.from({ length: 1001 }, () => ['a']);
  expect(await service.checkFile(await saveBook(many))).toMatchObject({ code: 'tooManyRows' });
});
