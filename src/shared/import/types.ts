import type { ImportColumn } from './columns';

export type RowErrorCode =
  | 'EMPTY_POST'
  | 'INVALID_LINK'
  | 'TEXT_TOO_LONG'
  | 'INSTAGRAM_TEXT'
  | 'INSTAGRAM_NEEDS_MEDIA'
  | 'THREADS_TEXT'
  | 'mediaMissing'
  | 'accountUnknown'
  | 'accountAmbiguous'
  | 'tagUnknown'
  | 'tagEmpty'
  | 'badTime'
  | 'pastTime'
  | 'timeNeedsAccount';

export interface RowError {
  /** As numbered in the sheet, or in the pasted answer. The header is row 1. */
  row: number;
  column: ImportColumn;
  code: RowErrorCode;
  /** The part of the cell that is wrong. */
  value: string;
}

export interface ImportPreview {
  /** Identifies the checked rows, which stay in the main process. */
  id: string;
  valid: number;
  invalid: number;
  errors: RowError[];
}

export type ImportRejection =
  | { code: 'notXlsx' | 'noRows' | 'tooManyRows' }
  | { code: 'badColumns'; missing: string[]; unknown: string[] };

export type ImportCheck =
  { status: 'checked'; preview: ImportPreview } | ({ status: 'rejected' } & ImportRejection);

export interface ImportOutcome {
  created: number;
  /** Targets with a time, and the ones that stayed drafts because of the queue rules. */
  scheduled: number;
  notScheduled: number;
  failed: { row: number; message: string }[];
}
