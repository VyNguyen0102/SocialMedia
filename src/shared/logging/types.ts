export const LOG_LEVELS = ['error', 'warn', 'info', 'debug'] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export interface LogEntry {
  /** Local time as written in the file: YYYY-MM-DD HH:mm:ss.SSS */
  time: string;
  level: LogLevel;
  /** Can have many lines, for example a stack trace. */
  text: string;
}

export interface LogPage {
  /** Newest first. */
  entries: LogEntry[];
  /** Lines that belong to no entry. */
  malformedLines: number;
  /** Why a file could not be read, or null. */
  error: string | null;
}

export const LOG_PAGE_SIZE = 500;
