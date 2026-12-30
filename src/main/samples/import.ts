import { NO_ANALYSIS } from '../../shared/samples/analysis';
import { textKey } from '../../shared/samples/text';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';
import type { ImportRejection } from '../../shared/import/types';
import { countCharacters } from '../../shared/posts/rules';
import {
  SAMPLE_COLUMN_HELP,
  SAMPLE_COLUMNS,
  type SampleColumn,
  type SampleImportCheck,
  type SampleImportOutcome,
  type SampleRowError,
} from '../../shared/samples/import';
import {
  cleanTags,
  dayProblem,
  isMetric,
  localDay,
  parseMetric,
  SAMPLE_LIMITS,
  sampleProblems,
  type SampleProblem,
} from '../../shared/samples/rules';
import {
  METRICS,
  SAMPLE_PLATFORMS,
  type MetricValues,
  type SampleInput,
} from '../../shared/samples/types';
import type { UiLanguage } from '../../shared/settings/schema';
import type { MainI18n } from '../i18n';
import { addHelp, addSheet, readSheetFile, toBuffer, type SheetRow } from '../import/workbook';
import { CodedError } from '../ipc/result';
import type { SamplesService } from './service';

export interface SampleImportService {
  checkFile(path: string): Promise<SampleImportCheck>;
  /** Saves the valid rows of a check. The check is then used up. */
  run(id: string): SampleImportOutcome;
  /** The rows as they were, with a column that lists their errors. */
  report(id: string): Promise<Buffer>;
}

interface CheckedRow extends SheetRow<SampleColumn> {
  input: SampleInput;
  errors: SampleRowError[];
}

const SHEET = 'Samples';

/** Excel turns a typed day into a time at midnight. */
const toDay = (cell: string): string | null =>
  cell === '' ? null : cell.replace(/^(\d{4}-\d{2}-\d{2}) 00:00$/, '$1');

function checkRow({ row, cells }: SheetRow<SampleColumn>, today: string): CheckedRow {
  const platform = cells.platform.toLowerCase() as SampleInput['platform'];
  const input: SampleInput = {
    ...{ id: null, platform, text: cells.text, channel: cells.channel, link: cells.link },
    ...{ publishedOn: toDay(cells.published_on), recordedOn: toDay(cells.recorded_on) },
    ...{ note: cells.note, tags: cleanTags(cells.tags.split(',')), imageIds: [] },
    metrics: Object.fromEntries(
      METRICS.map((metric) => [metric, parseMetric(cells[metric])]),
    ) as MetricValues,
    manualResult: null,
    analysis: NO_ANALYSIS,
  };
  const errors: SampleRowError[] = [];
  const fail = (column: SampleColumn, code: SampleProblem, value = cells[column]): void => {
    errors.push({ row, column, code, value });
  };
  for (const code of sampleProblems(input, today)) {
    if (code === 'emptyText' || code === 'textTooLong') fail('text', code, '');
    else if (code === 'badPlatform') fail('platform', code);
    else if (code === 'badLink') fail('link', code);
    else if (code === 'badTags') fail('tags', code, '');
    else if (code === 'tooLong') {
      const channelFits = countCharacters(input.channel) <= SAMPLE_LIMITS.channel;
      fail(channelFits ? 'note' : 'channel', code, '');
    }
  }
  for (const [column, day] of [
    ['published_on', input.publishedOn],
    ['recorded_on', input.recordedOn],
  ] as const) {
    const problem = dayProblem(day, today);
    if (problem) fail(column, problem);
  }
  for (const metric of METRICS) if (!isMetric(input.metrics[metric])) fail(metric, 'badMetric');
  const place = ({ column }: SampleRowError): number => SAMPLE_COLUMNS.indexOf(column);
  errors.sort((one, other) => place(one) - place(other));
  return { row, cells, input, errors };
}

export function createSampleImport({
  samples,
  i18n,
  now = () => new Date(),
}: {
  samples: Pick<SamplesService, 'save' | 'findSame' | 'transaction'>;
  i18n: Pick<MainI18n, 't'>;
  now?: () => Date;
}): SampleImportService {
  let current: { id: string; rows: CheckedRow[] } | null = null;

  const check = (rows: SheetRow<SampleColumn>[] | ImportRejection): SampleImportCheck => {
    if (!Array.isArray(rows)) return { status: 'rejected', ...rows };
    const today = localDay(now());
    const checked = rows.map((row) => checkRow(row, today));
    current = { id: randomUUID(), rows: checked };
    const valid = checked.filter(({ errors }) => errors.length === 0);
    // The second of two equal rows updates the first one.
    const seen = new Set<string>();
    let updated = 0;
    for (const { input } of valid) {
      const key = `${input.platform} ${textKey(input.text)}`;
      if (seen.has(key) || samples.findSame(input.platform, input.text) !== null) updated++;
      seen.add(key);
    }
    return {
      status: 'checked',
      preview: {
        ...{ id: current.id, added: valid.length - updated, updated },
        invalid: checked.length - valid.length,
        errors: checked.flatMap(({ errors }) => errors),
      },
    };
  };
  const find = (id: string): CheckedRow[] => {
    if (current?.id !== id) throw new CodedError('NOT_FOUND', 'The import is no longer open');
    return current.rows;
  };

  return {
    checkFile: async (path) => check(await readSheetFile(path, SHEET, SAMPLE_COLUMNS)),

    run(id) {
      const rows = find(id).filter(({ errors }) => errors.length === 0);
      // A second click must not import the rows again.
      current = null;
      const outcome: SampleImportOutcome = { added: 0, updated: 0, failed: [] };
      samples.transaction(() => {
        for (const { row, input } of rows) {
          try {
            const exists = samples.findSame(input.platform, input.text) !== null;
            samples.save(input, true);
            if (exists) outcome.updated++;
            else outcome.added++;
          } catch (err) {
            outcome.failed.push({ row, message: err instanceof Error ? err.message : String(err) });
          }
        }
      });
      return outcome;
    },

    report(id) {
      const book = new ExcelJS.Workbook();
      const sheet = addSheet(book, SHEET, [...SAMPLE_COLUMNS, 'errors']);
      for (const { cells, errors } of find(id)) {
        const texts = errors.map(
          ({ column, code }) => `${column}: ${i18n.t(`samples.problem.${code}`)}`,
        );
        sheet.addRow({ ...cells, errors: texts.join('; ') });
      }
      return toBuffer(book);
    },
  };
}

export function createSampleTemplate(language: UiLanguage): Promise<Buffer> {
  const book = new ExcelJS.Workbook();
  const sheet = addSheet(book, SHEET, [...SAMPLE_COLUMNS]);
  const vi = language === 'vi';
  const [facebook, threads] = SAMPLE_PLATFORMS;
  sheet.addRow({
    text: vi
      ? 'Đừng mua kem chống nắng nếu chưa đọc bài này.'
      : 'Do not buy sunscreen before you read this.',
    ...{ platform: facebook, channel: vi ? 'Tên trang' : 'Page name' },
    ...{ link: 'https://example.com/post', published_on: '2026-01-31' },
    ...{ likes: '1200', comments: '85', shares: '40', tags: vi ? 'làm đẹp, Tết' : 'beauty, sale' },
  });
  sheet.addRow({
    text: vi ? 'Mọi người thường ăn sáng món gì?' : 'What do you usually have for breakfast?',
    ...{ platform: threads, views: '15000', likes: '300', recorded_on: '2026-02-15' },
  });
  addHelp(book, SAMPLE_COLUMN_HELP[language], language);
  return toBuffer(book);
}
