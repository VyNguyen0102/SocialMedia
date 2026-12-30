import { randomUUID } from 'node:crypto';
import { createWriteStream, existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream } from 'node:stream/web';
import type { Account, Tag } from '../../shared/accounts/types';
import { parseAnswer, type SourceRow } from '../../shared/import/chatbot';
import { splitCell, type ImportColumn } from '../../shared/import/columns';
import type {
  ImportCheck,
  ImportOutcome,
  ImportRejection,
  RowError,
  RowErrorCode,
} from '../../shared/import/types';
import { validatePost } from '../../shared/posts/rules';
import { parseLocalTime, toLocalInput } from '../../shared/scheduler/slots';
import type { AccountsRepository } from '../accounts/repository';
import type { MainI18n } from '../i18n';
import { CodedError } from '../ipc/result';
import type { MediaService } from '../media/service';
import type { PostsService } from '../posts/service';
import type { TargetsRepository } from '../scheduler/targets';
import { createReport, readWorkbook } from './workbook';

export interface ImportService {
  checkFile(path: string): Promise<ImportCheck>;
  checkAnswer(answer: string): ImportCheck;
  /** Imports the valid rows of a check. The check is then used up. */
  run(id: string): Promise<ImportOutcome>;
  report(id: string): Promise<Buffer>;
}

export interface ImportDeps {
  accounts: Pick<AccountsRepository, 'list' | 'tagLinks'>;
  tags: { list(): Tag[] };
  media: Pick<MediaService, 'importFile'>;
  posts: Pick<PostsService, 'createDrafts' | 'get'>;
  targets: Pick<TargetsRepository, 'schedule'>;
  i18n: Pick<MainI18n, 't'>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  now?: () => Date;
}

interface CheckedRow extends SourceRow {
  accountIds: string[];
  media: string[];
  at: Date | null;
  errors: RowError[];
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const same = (a: string, b: string): boolean =>
  a.normalize('NFC').toLowerCase() === b.normalize('NFC').toLowerCase();
const isUrl = (text: string): boolean => /^https?:\/\//i.test(text);

function parseTime(text: string): Date | null {
  const match = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d)(?::[0-5]\d)?$/.exec(text);
  const date = match ? parseLocalTime(`${match[1]}T${match[2]}`) : null;
  // Otherwise February 30 would become March 2.
  return date && toLocalInput(date).startsWith(match?.[1] ?? '') ? date : null;
}

export function createImportService({
  accounts,
  tags,
  media,
  posts,
  targets,
  i18n,
  fetch,
  now = () => new Date(),
}: ImportDeps): ImportService {
  let current: { id: string; rows: CheckedRow[] } | null = null;

  const checkRow = ({ row, cells }: SourceRow, folder: string | null): CheckedRow => {
    const errors: RowError[] = [];
    const fail = (column: ImportColumn, code: RowErrorCode, value = ''): void => {
      errors.push({ row, column, code, value });
    };

    const accountIds = new Set<string>();
    for (const name of splitCell(cells.accounts)) {
      if (name.startsWith('#')) {
        const tag = tags.list().find((item) => same(item.name, name.slice(1).trim()));
        const members = [...accounts.tagLinks()].flatMap(([id, tagIds]) =>
          tag && tagIds.includes(tag.id) ? id : [],
        );
        if (!tag) fail('accounts', 'tagUnknown', name);
        else if (members.length === 0) fail('accounts', 'tagEmpty', name);
        members.forEach((id) => accountIds.add(id));
      } else {
        const found = accounts.list().filter((account) => same(account.name, name));
        if (found.length === 0) fail('accounts', 'accountUnknown', name);
        else if (found.length > 1) fail('accounts', 'accountAmbiguous', name);
        else accountIds.add(found[0]?.id ?? '');
      }
    }

    const files = splitCell(cells.media).map((item) => {
      if (isUrl(item)) return item;
      const path = folder !== null && !isAbsolute(item) ? resolve(folder, item) : item;
      if (!isAbsolute(path) || !existsSync(path)) fail('media', 'mediaMissing', item);
      return path;
    });

    let at: Date | null = null;
    if (cells.schedule_time !== '') {
      at = parseTime(cells.schedule_time);
      if (!at) fail('schedule_time', 'badTime', cells.schedule_time);
      else if (at <= now()) fail('schedule_time', 'pastTime', cells.schedule_time);
      else if (splitCell(cells.accounts).length === 0) fail('schedule_time', 'timeNeedsAccount');
    }

    const targetAccounts: Account[] = accounts.list().filter(({ id }) => accountIds.has(id));
    // The kinds of the media are only known once they are in the library.
    const content = validatePost({
      ...{ text: cells.text, link: cells.link, accounts: targetAccounts },
      mediaKinds: files.length > 0 ? ['image'] : [],
    });
    for (const code of content.errors) {
      if (code === 'INVALID_LINK') fail('link', code, cells.link);
      else if (code === 'INSTAGRAM_NEEDS_MEDIA') fail('media', code);
      else if (code === 'INSTAGRAM_TEXT' || code === 'THREADS_TEXT') fail('text', code);
      else if (code === 'EMPTY_POST' || code === 'TEXT_TOO_LONG') fail('text', code);
    }
    return { row, cells, accountIds: [...accountIds], media: files, at, errors };
  };

  const check = (rows: SourceRow[] | ImportRejection, folder: string | null): ImportCheck => {
    if (!Array.isArray(rows)) return { status: 'rejected', ...rows };
    const checked = rows.map((row) => checkRow(row, folder));
    current = { id: randomUUID(), rows: checked };
    const invalid = checked.filter(({ errors }) => errors.length > 0).length;
    return {
      status: 'checked',
      preview: {
        ...{ id: current.id, valid: checked.length - invalid, invalid },
        errors: checked.flatMap(({ errors }) => errors),
      },
    };
  };
  const find = (id: string): CheckedRow[] => {
    if (current?.id !== id) throw new CodedError('NOT_FOUND', 'The import is no longer open');
    return current.rows;
  };

  const importMedia = async (source: string, folder: string): Promise<string> => {
    let path = source;
    if (isUrl(source)) {
      const response = await fetch(source, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
      if (!response.ok || !response.body) {
        throw new Error(i18n.t('import.downloadFailed', { url: source, status: response.status }));
      }
      const rawPath = new URL(source).pathname;
      let decodedPath = rawPath;
      try {
        decodedPath = decodeURIComponent(rawPath);
      } catch {
        // Keep raw pathname when percent-encoding is malformed (e.g., "50%_off.jpg").
      }
      const name = basename(decodedPath).replace(/[\\/:*?"<>|]/g, '_');
      const safeName =
        name === '' || name === '.' || name === '..' || name.length > 120
          ? `media${extname(name).slice(0, 8)}`
          : name;
      path = join(folder, safeName);
      await pipeline(
        Readable.fromWeb(response.body as ReadableStream<Uint8Array>),
        createWriteStream(path),
      );
    }
    const result = await media.importFile(path);
    if (result.status !== 'rejected') return result.item.id;
    throw new Error(`${result.name}: ${i18n.t(`media.reject.${result.reason}`)}`);
  };

  return {
    async checkFile(path) {
      if (extname(path).toLowerCase() !== '.xlsx' || (await stat(path)).size > MAX_FILE_BYTES) {
        return { status: 'rejected', code: 'notXlsx' };
      }
      return check(await readWorkbook(await readFile(path)), dirname(path));
    },
    checkAnswer: (answer) => check(parseAnswer(answer), null),

    async run(id) {
      const rows = find(id).filter(({ errors }) => errors.length === 0);
      // A second click must not import the rows again.
      current = null;
      const outcome: ImportOutcome = { created: 0, scheduled: 0, notScheduled: 0, failed: [] };
      const folder = await mkdtemp(join(tmpdir(), 'smm-import-'));
      try {
        for (const { row, cells, accountIds, media: files, at } of rows) {
          try {
            const mediaIds: string[] = [];
            for (const file of files) mediaIds.push(await importMedia(file, folder));
            const [postId = ''] = posts.createDrafts(
              [{ text: cells.text, link: cells.link, accountIds, mediaIds }],
              'excel',
            );
            outcome.created++;
            if (!at) continue;
            const ids = posts.get(postId).targets.map((target) => target.id);
            const { changed, skipped } = targets.schedule(ids, at);
            outcome.scheduled += changed.length;
            outcome.notScheduled += skipped.length;
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err);
            outcome.failed.push({ row, message });
          }
        }
      } finally {
        await rm(folder, { recursive: true, force: true });
      }
      return outcome;
    },

    report: (id) =>
      createReport(
        find(id).map(({ row, cells, errors }) => ({
          ...{ row, cells },
          errors: errors
            .map(
              ({ column, code, value }) =>
                `${column}: ${i18n.t(`import.error.${code}`, { value })}`,
            )
            .join('; '),
        })),
      ),
  };
}
