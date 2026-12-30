import { readFile, stat } from 'node:fs/promises';
import { extname } from 'node:path';
import ExcelJS from 'exceljs';
import type { SourceRow } from '../../shared/import/chatbot';
import { COLUMN_HELP, IMPORT_COLUMNS, MAX_ROWS } from '../../shared/import/columns';
import type { ImportRejection } from '../../shared/import/types';
import type { UiLanguage } from '../../shared/settings/schema';

const SHEET = 'Posts';
const MAX_FILE_BYTES = 20 * 1024 * 1024;
/** Wide columns of the files that the app writes. */
const WIDE = ['text', 'errors'];

export interface SheetRow<C extends string> {
  /** As numbered in the sheet; the header is row 1. */
  row: number;
  cells: Record<C, string>;
}

function extractValue(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) {
    // Excel has no time zones; the library puts the time shown in the cell into UTC.
    const rounded = new Date(value.getTime() + 30_000);
    return rounded.toISOString().slice(0, 16).replace('T', ' ');
  }
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if ('result' in obj) return extractValue(obj['result']);
    if (Array.isArray(obj['richText'])) {
      return obj['richText']
        .map((part) =>
          typeof part === 'object' &&
          part !== null &&
          typeof (part as { text?: unknown }).text === 'string'
            ? (part as { text: string }).text
            : '',
        )
        .join('')
        .trim();
    }
    if ('hyperlink' in obj) {
      const label = extractValue(obj['text']);
      return label !== '' ? label : extractValue(obj['hyperlink']);
    }
    if (typeof obj['error'] === 'string') return obj['error'];
  }
  return '';
}

function cellText(cell: ExcelJS.Cell): string {
  return extractValue(cell.value);
}

/** Reads the sheet with the name, or the first one. Rows without any text are left out. */
async function readSheet<C extends string>(
  data: Buffer,
  name: string,
  columns: readonly C[],
): Promise<SheetRow<C>[] | ImportRejection> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(data as unknown as ExcelJS.Buffer);
  } catch {
    return { code: 'notXlsx' };
  }
  const sheet = book.getWorksheet(name) ?? book.worksheets[0];
  if (!sheet) return { code: 'notXlsx' };

  const positions = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    positions.set(cellText(cell).toLowerCase(), column);
  });
  const missing = columns.filter((column) => !positions.has(column));
  if (missing.length > 0) return { code: 'badColumns', missing, unknown: [] };

  const rows: SheetRow<C>[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const cells = Object.fromEntries(
      columns.map((column) => [column, cellText(row.getCell(positions.get(column) ?? 0))]),
    ) as Record<C, string>;
    if (Object.values<string>(cells).some((text) => text !== '')) rows.push({ row: number, cells });
  });
  if (rows.length === 0) return { code: 'noRows' };
  return rows.length > MAX_ROWS ? { code: 'tooManyRows' } : rows;
}

export const readWorkbook = (data: Buffer): Promise<SourceRow[] | ImportRejection> =>
  readSheet(data, SHEET, IMPORT_COLUMNS);

/** The rows of an .xlsx file. */
export async function readSheetFile<C extends string>(
  path: string,
  name: string,
  columns: readonly C[],
): Promise<SheetRow<C>[] | ImportRejection> {
  if (extname(path).toLowerCase() !== '.xlsx' || (await stat(path)).size > MAX_FILE_BYTES) {
    return { code: 'notXlsx' };
  }
  return readSheet(await readFile(path), name, columns);
}

export const readPostsFile = (path: string): Promise<SourceRow[] | ImportRejection> =>
  readSheetFile(path, SHEET, IMPORT_COLUMNS);

export function addSheet(
  book: ExcelJS.Workbook,
  sheetName: string,
  columns: string[],
): ExcelJS.Worksheet {
  const sheet = book.addWorksheet(sheetName);
  sheet.columns = columns.map((name) => ({
    ...{ header: name, key: name, width: WIDE.includes(name) ? 60 : columns.length > 8 ? 16 : 26 },
    // Text format, so Excel keeps the times as they are typed.
    style: { numFmt: '@' },
  }));
  sheet.getRow(1).font = { bold: true };
  return sheet;
}

export const toBuffer = async (book: ExcelJS.Workbook): Promise<Buffer> =>
  Buffer.from(await book.xlsx.writeBuffer());

/** A second sheet that explains the columns. */
export function addHelp(
  book: ExcelJS.Workbook,
  columns: Record<string, string>,
  language: UiLanguage,
): void {
  const help = book.addWorksheet('Instructions');
  help.columns = [{ width: 18 }, { width: 100 }];
  for (const [name, text] of Object.entries(columns)) help.addRow([name, text]);
  help.addRow([
    '',
    language === 'vi'
      ? `Tối đa ${MAX_ROWS} dòng. Hãy xóa hai dòng ví dụ.`
      : `Up to ${MAX_ROWS} rows. Delete the two example rows.`,
  ]);
}

export function createTemplate(language: UiLanguage): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = addSheet(book, SHEET, [...IMPORT_COLUMNS]);
  const vi = language === 'vi';
  sheet.addRow({
    text: vi
      ? 'Chào buổi sáng! Hôm nay bạn uống gì?'
      : 'Good morning! What are you drinking today?',
    link: 'https://example.com',
    accounts: vi ? 'Tên tài khoản' : 'Account name',
  });
  sheet.addRow({
    text: vi ? 'Khuyến mãi cuối tuần' : 'Weekend sale',
    media: 'https://example.com/photo.jpg',
    accounts: vi ? '#nhãn|Tên tài khoản' : '#tag|Account name',
    schedule_time: '2030-01-31 09:00',
  });
  addHelp(book, COLUMN_HELP[language], language);
  return toBuffer(book);
}

/** The rows as they were, with a column that lists their errors. */
export function createReport(rows: (SourceRow & { errors: string })[]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = addSheet(book, SHEET, [...IMPORT_COLUMNS, 'errors']);
  for (const { cells, errors } of rows) sheet.addRow({ ...cells, errors });
  return toBuffer(book);
}
