import type { UiLanguage } from '../settings/schema';

export const IMPORT_COLUMNS = ['text', 'link', 'media', 'accounts', 'schedule_time'] as const;
export type ImportColumn = (typeof IMPORT_COLUMNS)[number];
export type ImportCells = Record<ImportColumn, string>;

export const TIME_FORMAT = 'YYYY-MM-DD HH:mm';
export const SEPARATOR = '|';
export const MAX_ROWS = 1000;

/** What goes into a column; shown in the template and told to the chatbot. */
export const COLUMN_HELP: Record<UiLanguage, ImportCells> = {
  en: {
    text: 'the text of the post, up to 63,206 characters. It may be empty if the row has a link or media.',
    link: 'optional web address that starts with http:// or https://.',
    media: `optional images or videos: full file paths or web addresses, separated by ${SEPARATOR}.`,
    accounts: `names of accounts in the app, or #tag for all accounts with that tag, separated by ${SEPARATOR}.`,
    schedule_time: `optional local time in the format ${TIME_FORMAT}. Without it, the post is a draft.`,
  },
  vi: {
    text: 'nội dung bài đăng, tối đa 63.206 ký tự. Có thể để trống nếu dòng có liên kết hoặc ảnh, video.',
    link: 'địa chỉ web, không bắt buộc, bắt đầu bằng http:// hoặc https://.',
    media: `ảnh hoặc video, không bắt buộc: đường dẫn đầy đủ của file hoặc địa chỉ web, cách nhau bằng ${SEPARATOR}.`,
    accounts: `tên tài khoản trong app, hoặc #nhãn để chọn mọi tài khoản có nhãn đó, cách nhau bằng ${SEPARATOR}.`,
    schedule_time: `giờ đăng theo giờ máy, không bắt buộc, dạng ${TIME_FORMAT}. Để trống thì bài là bản nháp.`,
  },
};

export function splitCell(cell: string): string[] {
  return cell
    .split(SEPARATOR)
    .map((part) => part.trim())
    .filter((part) => part !== '');
}
