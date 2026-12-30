import { readFile } from 'node:fs/promises';
import {
  LOG_LEVELS,
  LOG_PAGE_SIZE,
  type LogEntry,
  type LogLevel,
  type LogPage,
} from '../../shared/logging/types';
import { LOG_ARCHIVES, logFile } from './logger';

const HEADER = new RegExp(
  `^\\[(\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d:\\d\\d\\.\\d{3})\\] \\[(${LOG_LEVELS.join('|')})\\] ?(.*)$`,
);

/** Entries in file order. */
function parse(content: string): { entries: LogEntry[]; malformedLines: number } {
  const entries: LogEntry[] = [];
  let malformedLines = 0;
  for (const line of content.replace(/\r?\n$/, '').split(/\r?\n/)) {
    const [, time, level, text] = HEADER.exec(line) ?? [];
    const last = entries.at(-1);
    if (time !== undefined) entries.push({ time, level: level as LogLevel, text: text ?? '' });
    else if (last) last.text += `\n${line}`;
    else if (line !== '') malformedLines++;
  }
  return { entries, malformedLines };
}

/** The newest entries of a level. Reads older files only if they are needed. */
export async function readLogs(folder: string, level: LogLevel | 'all'): Promise<LogPage> {
  const page: LogPage = { entries: [], malformedLines: 0, error: null };
  for (let archive = 0; archive <= LOG_ARCHIVES; archive++) {
    if (page.entries.length >= LOG_PAGE_SIZE) break;
    let content: string;
    try {
      content = await readFile(logFile(folder, archive), 'utf8');
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        page.error ??= err instanceof Error ? err.message : String(err);
      }
      continue;
    }
    const { entries, malformedLines } = parse(content);
    const matching = entries.filter((entry) => level === 'all' || entry.level === level);
    page.entries.push(...matching.reverse());
    page.malformedLines += malformedLines;
  }
  page.entries.length = Math.min(page.entries.length, LOG_PAGE_SIZE);
  return page;
}
