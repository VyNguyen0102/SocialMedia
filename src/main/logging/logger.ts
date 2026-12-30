import { existsSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import log from 'electron-log/node';
import { formatForLog } from './redact';

export const LOG_ARCHIVES = 5;

/** archive 0 is the current file; higher numbers are older. */
export function logFile(folder: string, archive = 0): string {
  return join(folder, archive === 0 ? 'app.log' : `app.${archive}.log`);
}

function rotate(folder: string): void {
  rmSync(logFile(folder, LOG_ARCHIVES), { force: true });
  for (let archive = LOG_ARCHIVES - 1; archive >= 0; archive--) {
    const file = logFile(folder, archive);
    if (existsSync(file)) renameSync(file, logFile(folder, archive + 1));
  }
}

export interface LoggerOptions {
  folder: string;
  isPackaged: boolean;
  /** Read for every entry. The values are replaced with ***. */
  getSecrets: () => Iterable<string>;
  maxSize?: number;
  /** Also print entries to the terminal. */
  print?: boolean;
}

export type AppLogger = Pick<Console, 'error' | 'warn' | 'info' | 'debug' | 'log'>;

export function createLogger({
  folder,
  isPackaged,
  getSecrets,
  maxSize = 5 * 1024 * 1024,
  print = true,
}: LoggerOptions): AppLogger {
  const logger = log.create({ logId: folder });
  const { file, console: terminal } = logger.transports;
  file.resolvePathFn = () => logFile(folder);
  file.level = isPackaged ? 'info' : 'debug';
  // electron-log puts a space before the text.
  file.format = '[{y}-{m}-{d} {h}:{i}:{s}.{ms}] [{level}]{text}';
  file.maxSize = maxSize;
  file.archiveLogFn = () => rotate(folder);
  if (!print) terminal.level = false;
  logger.hooks.push((message) => ({
    ...message,
    data: [formatForLog(message.data, getSecrets())],
  }));
  return logger.functions;
}
