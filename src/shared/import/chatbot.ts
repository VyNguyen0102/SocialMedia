import type { UiLanguage } from '../settings/schema';
import {
  COLUMN_HELP,
  IMPORT_COLUMNS,
  MAX_ROWS,
  SEPARATOR,
  TIME_FORMAT,
  type ImportCells,
  type ImportColumn,
} from './columns';
import type { ImportRejection } from './types';

export interface ChatbotInput {
  topic: string;
  /** Text of the number field. */
  count: string;
  /** Account names and #tags in the order they were picked. */
  accounts: string[];
  postLanguage: UiLanguage;
  /** YYYY-MM-DD; both or none. */
  startDate: string;
  endDate: string;
}

export type ChatbotProblem = 'badCount' | 'oneDate' | 'endBeforeStart' | 'startInPast';

/** today: YYYY-MM-DD */
export function chatbotProblems(input: ChatbotInput, today: string): ChatbotProblem[] {
  const { count, startDate, endDate } = input;
  const problems: ChatbotProblem[] = [];
  if (!/^\d+$/.test(count.trim()) || Number(count) < 1 || Number(count) > MAX_ROWS) {
    problems.push('badCount');
  }
  if ((startDate === '') !== (endDate === '')) problems.push('oneDate');
  else if (startDate !== '') {
    if (endDate < startDate) problems.push('endBeforeStart');
    if (startDate < today) problems.push('startInPast');
  }
  return problems;
}

/** Texts are joined, never used as templates, so the user's own words stay as typed. */
export function buildChatbotPrompt(input: ChatbotInput, uiLanguage: UiLanguage): string {
  const { postLanguage, startDate, endDate } = input;
  const topic = input.topic.trim();
  const count = String(Number(input.count));
  const accounts = input.accounts.join(SEPARATOR);
  const columns = IMPORT_COLUMNS.map((name) => `- ${name}: ${COLUMN_HELP[uiLanguage][name]}`);
  const header = IMPORT_COLUMNS.join(', ');

  if (uiLanguage === 'vi') {
    return [
      `Hãy viết ${count} bài đăng mạng xã hội và trả lời dưới dạng một bảng để tôi nhập vào ứng dụng.`,
      topic === '' ? 'Hãy tự chọn các chủ đề đa dạng.' : `Chủ đề: ${topic}`,
      `Viết toàn bộ nội dung bài đăng bằng ${postLanguage === 'vi' ? 'tiếng Việt' : 'tiếng Anh'}.`,
      '',
      'Các cột:',
      ...columns,
      '',
      'Quy tắc:',
      `- Nhiều giá trị trong một ô cách nhau bằng '${SEPARATOR}'. Ngày giờ có dạng ${TIME_FORMAT}.`,
      accounts === ''
        ? '- Để trống cột accounts.'
        : `- Ở mọi dòng, chép đúng từng ký tự giá trị này vào cột accounts: ${accounts}`,
      startDate === ''
        ? '- Để trống cột schedule_time.'
        : `- Đặt schedule_time trong khoảng từ ${startDate} 00:00 đến ${endDate} 23:59, dạng ${TIME_FORMAT}, rải đều.`,
      '- Để trống cột media. Không bao giờ tự bịa đường dẫn file hay địa chỉ web.',
      '',
      'Định dạng trả lời:',
      '- Đúng một khối mã, các giá trị cách nhau bằng ký tự tab.',
      `- Dòng đầu là tên cột theo thứ tự này: ${header}.`,
      '- Mỗi bài một dòng. Không có ký tự tab trong ô. Viết xuống dòng trong ô bằng hai ký tự \\n.',
    ].join('\n');
  }
  return [
    `Write ${count} social media posts and answer with a table that I can import into an app.`,
    topic === '' ? 'Choose varied topics yourself.' : `Topic: ${topic}`,
    `Write all post text in ${postLanguage === 'vi' ? 'Vietnamese' : 'English'}.`,
    '',
    'Columns:',
    ...columns,
    '',
    'Rules:',
    `- Separate several values in one cell with '${SEPARATOR}'. Dates have the format ${TIME_FORMAT}.`,
    accounts === ''
      ? '- Leave the accounts column empty.'
      : `- In every row, copy this accounts value exactly, character for character: ${accounts}`,
    startDate === ''
      ? '- Leave schedule_time blank.'
      : `- Set schedule_time between ${startDate} 00:00 and ${endDate} 23:59 in the format ${TIME_FORMAT}, spread evenly.`,
    '- Leave the media column empty. Never invent file paths or URLs.',
    '',
    'Output format:',
    '- Exactly one code block with tab-separated values.',
    `- The first row is the header with the column names in this order: ${header}.`,
    '- One row per post. No tab characters inside cells. Write line breaks inside a cell as the two characters \\n.',
  ].join('\n');
}

export interface SourceRow {
  row: number;
  cells: ImportCells;
}

const emptyCells = (): ImportCells => ({
  ...{ text: '', link: '', media: '', accounts: '', schedule_time: '' },
});

/** Reads a chatbot's table, with or without a code fence and words around it. */
export function parseAnswer(answer: string): SourceRow[] | ImportRejection {
  const fence = /```[^\n]*\n([\s\S]*?)```/.exec(answer)?.[1];
  const lines = (fence ?? answer).split(/\r?\n/);
  const names = (line: string): string[] => line.split('\t').map((cell) => cell.trim());
  const isColumn = (name: string): name is ImportColumn =>
    (IMPORT_COLUMNS as readonly string[]).includes(name);
  // Without a fence, the header is the first line with a tab and a known column.
  const headerLine = lines.findIndex((line) => line.includes('\t') && names(line).some(isColumn));
  const header = names(lines[headerLine] ?? '').filter((name) => name !== '');
  const missing = IMPORT_COLUMNS.filter((name) => !header.includes(name));
  const unknown = header.filter((name) => !isColumn(name));
  if (missing.length + unknown.length > 0) return { code: 'badColumns', missing, unknown };

  const order = names(lines[headerLine] ?? '');
  const rows: SourceRow[] = [];
  for (const line of lines.slice(headerLine + 1)) {
    if (line.trim() === '') continue;
    // Words after a table without a fence.
    if (fence === undefined && !line.includes('\t')) break;
    const cells = emptyCells();
    line.split('\t').forEach((cell, index) => {
      const name = order[index] ?? '';
      if (isColumn(name)) cells[name] = cell.replaceAll('\\n', '\n').trim();
    });
    rows.push({ row: rows.length + 2, cells });
  }
  if (rows.length === 0) return { code: 'noRows' };
  return rows.length > MAX_ROWS ? { code: 'tooManyRows' } : rows;
}
