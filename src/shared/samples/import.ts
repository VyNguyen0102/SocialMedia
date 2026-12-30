import type { ImportRejection } from '../import/types';
import type { UiLanguage } from '../settings/schema';
import type { SampleProblem } from './rules';

// prettier-ignore
export const SAMPLE_COLUMNS = [
  'text', 'platform', 'channel', 'link', 'published_on',
  'views', 'likes', 'comments', 'shares', 'recorded_on', 'tags', 'note',
] as const;
export type SampleColumn = (typeof SAMPLE_COLUMNS)[number];
export type SampleCells = Record<SampleColumn, string>;

/** Shown in the template. */
export const SAMPLE_COLUMN_HELP: Record<UiLanguage, SampleCells> = {
  en: {
    text: 'the whole text of the original post. Required.',
    platform: 'Facebook or Threads. Required.',
    channel: 'name of the page or person that posted it. Always write it the same way.',
    link: 'web address of the original post, starting with http:// or https://.',
    published_on: 'day of the original post in the format YYYY-MM-DD.',
    views: 'number of views. Leave it empty if you do not know it.',
    likes: 'number of likes and other reactions.',
    comments: 'number of comments.',
    shares: 'number of shares or reposts.',
    recorded_on: 'day you read the numbers, in the format YYYY-MM-DD. Empty: today.',
    tags: 'your own tags, separated by commas.',
    note: 'anything you want to remember about the post.',
  },
  vi: {
    text: 'toàn bộ nội dung bài gốc. Bắt buộc.',
    platform: 'Facebook hoặc Threads. Bắt buộc.',
    channel: 'tên trang hoặc người đăng. Luôn viết giống nhau cho cùng một trang.',
    link: 'địa chỉ bài gốc, bắt đầu bằng http:// hoặc https://.',
    published_on: 'ngày đăng bài gốc, dạng YYYY-MM-DD (năm-tháng-ngày).',
    views: 'số lượt xem. Để trống nếu không biết.',
    likes: 'số lượt thích và cảm xúc khác.',
    comments: 'số bình luận.',
    shares: 'số lượt chia sẻ hoặc đăng lại.',
    recorded_on: 'ngày bạn xem số liệu, dạng YYYY-MM-DD. Để trống là hôm nay.',
    tags: 'nhãn tự đặt, cách nhau bằng dấu phẩy.',
    note: 'điều bạn muốn ghi nhớ về bài.',
  },
};

export interface SampleRowError {
  /** As numbered in the sheet; the header is row 1. */
  row: number;
  column: SampleColumn;
  code: SampleProblem;
  /** The cell; empty for long texts. */
  value: string;
}

export interface SampleImportPreview {
  /** Identifies the checked rows, which stay in the main process. */
  id: string;
  /** Valid rows that add a sample, and the ones that update one. */
  added: number;
  updated: number;
  invalid: number;
  errors: SampleRowError[];
}

export type SampleImportCheck =
  { status: 'checked'; preview: SampleImportPreview } | ({ status: 'rejected' } & ImportRejection);

export interface SampleImportOutcome {
  added: number;
  updated: number;
  failed: { row: number; message: string }[];
}
