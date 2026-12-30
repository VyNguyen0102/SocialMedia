import ExcelJS from 'exceljs';
import type { SourceRow } from '../../shared/import/chatbot';
import {
  COLUMN_HELP,
  IMPORT_COLUMNS,
  MAX_ROWS,
  type ImportCells,
} from '../../shared/import/columns';
import type { ImportRejection } from '../../shared/import/types';
import type { UiLanguage } from '../../shared/settings/schema';

const SHEET = 'Posts';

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

/** Reads the first sheet, or the one named Posts. Rows without any text are left out. */
export async function readWorkbook(data: Buffer): Promise<SourceRow[] | ImportRejection> {
  const book = new ExcelJS.Workbook();
  try {
    await book.xlsx.load(data as unknown as ExcelJS.Buffer);
  } catch {
    return { code: 'notXlsx' };
  }
  const sheet = book.getWorksheet(SHEET) ?? book.worksheets[0];
  if (!sheet) return { code: 'notXlsx' };

  const positions = new Map<string, number>();
  sheet.getRow(1).eachCell((cell, column) => {
    positions.set(cellText(cell).toLowerCase(), column);
  });
  const missing = IMPORT_COLUMNS.filter((name) => !positions.has(name));
  if (missing.length > 0) return { code: 'badColumns', missing, unknown: [] };

  const rows: SourceRow[] = [];
  sheet.eachRow((row, number) => {
    if (number === 1) return;
    const cells = Object.fromEntries(
      IMPORT_COLUMNS.map((name) => [name, cellText(row.getCell(positions.get(name) ?? 0))]),
    ) as ImportCells;
    if (Object.values(cells).some((text) => text !== '')) rows.push({ row: number, cells });
  });
  if (rows.length === 0) return { code: 'noRows' };
  return rows.length > MAX_ROWS ? { code: 'tooManyRows' } : rows;
}

function addSheet(book: ExcelJS.Workbook, columns: string[]): ExcelJS.Worksheet {
  const sheet = book.addWorksheet(SHEET);
  sheet.columns = columns.map((name) => ({
    ...{ header: name, key: name, width: name === 'text' || name === 'errors' ? 60 : 26 },
    // Text format, so Excel keeps the times as they are typed.
    style: { numFmt: '@' },
  }));
  sheet.getRow(1).font = { bold: true };
  return sheet;
}

const toBuffer = async (book: ExcelJS.Workbook): Promise<Buffer> =>
  Buffer.from(await book.xlsx.writeBuffer());

export function createTemplate(language: UiLanguage): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = addSheet(book, [...IMPORT_COLUMNS]);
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
  const help = book.addWorksheet('Instructions');
  help.columns = [{ width: 18 }, { width: 100 }];
  for (const name of IMPORT_COLUMNS) help.addRow([name, COLUMN_HELP[language][name]]);
  help.addRow([
    '',
    vi
      ? `Tối đa ${MAX_ROWS} dòng. Hãy xóa hai dòng ví dụ.`
      : `Up to ${MAX_ROWS} rows. Delete the two example rows.`,
  ]);
  return toBuffer(book);
}

/** The rows as they were, with a column that lists their errors. */
export function createReport(rows: (SourceRow & { errors: string })[]): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = addSheet(book, [...IMPORT_COLUMNS, 'errors']);
  for (const { cells, errors } of rows) sheet.addRow({ ...cells, errors });
  return toBuffer(book);
}
