import { createHash, randomUUID } from 'node:crypto';
import {
  analysisProblems,
  cleanAnalysis,
  mergeAnalysis,
  type Analysis,
} from '../../shared/samples/analysis';
import { cleanTags, localDay, sampleProblems } from '../../shared/samples/rules';
import { textKey } from '../../shared/samples/text';
import {
  METRICS,
  type MetricValues,
  type Sample,
  type SampleImage,
  type SampleInput,
  type SamplePlatform,
  type SaveSampleResult,
} from '../../shared/samples/types';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';

export interface SamplesService {
  /** Newest first. */
  list(): Sample[];
  get(id: string): Sample;
  /**
   * Saves nothing if another sample has the same text. With merge, a new sample then
   * updates that one: what the input leaves empty stays, tags and images are added.
   */
  save(input: SampleInput, merge: boolean): SaveSampleResult;
  /** Id of the sample with this text, or null. */
  findSame(platform: SamplePlatform, text: string): string | null;
  /** Undoes everything if run throws. */
  transaction<T>(run: () => T): T;
  /** Replaces the analysis of the sample. */
  saveAnalysis(id: string, analysis: Analysis): void;
  setFavorite(id: string, favorite: boolean): void;
  delete(id: string): void;
  /** Texts of the samples that show the media. */
  textsWithMedia(mediaId: string): string[];
}

type SampleRow = Omit<Sample, 'favorite' | 'tags' | 'images' | 'metrics' | 'analysis'> & {
  favorite: number;
  /** JSON */
  labels: string;
  quotes: string;
  skeleton: string;
};
type MetricsRow = NonNullable<Sample['metrics']>;

/** Same for texts that only differ in spaces or upper case. */
export const hashOf = (text: string): string =>
  createHash('sha256').update(textKey(text)).digest('hex');

function groupBy<T extends { sampleId: string }>(rows: T[]): Map<string, Omit<T, 'sampleId'>[]> {
  const groups = new Map<string, Omit<T, 'sampleId'>[]>();
  for (const { sampleId, ...row } of rows) {
    const group = groups.get(sampleId);
    if (group) group.push(row);
    else groups.set(sampleId, [row]);
  }
  return groups;
}

export function createSamplesService(
  getDb: () => Db,
  now: () => Date = () => new Date(),
): SamplesService {
  /** All samples, or only the one with the id. */
  const load = (id: string | null): Sample[] => {
    const db = getDb();
    const rows = db
      .prepare<{ id: string | null }, SampleRow>(
        `SELECT id, platform, text, channel, link, published_on AS publishedOn, note, favorite,
           manual_result AS manualResult, labels, quotes, skeleton,
           (SELECT COUNT(*) FROM post_samples WHERE sample_id = samples.id) AS usedCount,
           created_at AS createdAt
         FROM samples WHERE :id IS NULL OR id = :id ORDER BY created_at DESC, rowid DESC`,
      )
      .all({ id });
    const tags = groupBy(
      db
        .prepare<{ id: string | null }, { sampleId: string; name: string }>(
          `SELECT sample_id AS sampleId, name FROM sample_tags
           WHERE :id IS NULL OR sample_id = :id ORDER BY position`,
        )
        .all({ id }),
    );
    const images = groupBy(
      db
        .prepare<{ id: string | null }, SampleImage & { sampleId: string }>(
          `SELECT s.sample_id AS sampleId, m.id, m.original_name AS name, m.sha256
           FROM sample_media s JOIN media m ON m.id = s.media_id
           WHERE :id IS NULL OR s.sample_id = :id ORDER BY s.position`,
        )
        .all({ id }),
    );
    const metrics = groupBy(
      db
        .prepare<{ id: string | null }, MetricsRow & { sampleId: string }>(
          `SELECT sample_id AS sampleId, recorded_on AS recordedOn, views, likes, comments, shares
           FROM sample_metrics WHERE :id IS NULL OR sample_id = :id ORDER BY recorded_on`,
        )
        .all({ id }),
    );
    return rows.map(({ labels, quotes, skeleton, ...row }) => {
      const latest = metrics.get(row.id)?.at(-1);
      return {
        ...row,
        favorite: row.favorite === 1,
        tags: (tags.get(row.id) ?? []).map(({ name }) => name),
        images: images.get(row.id) ?? [],
        analysis: {
          labels: JSON.parse(labels) as Analysis['labels'],
          quotes: JSON.parse(quotes) as Analysis['quotes'],
          skeleton,
        },
        metrics: latest && METRICS.some((metric) => latest[metric] !== null) ? latest : null,
      };
    });
  };

  const get = (id: string): Sample => {
    const [sample] = load(id);
    if (!sample) throw new CodedError('NOT_FOUND', 'Sample not found');
    return sample;
  };

  const findSame = (platform: SamplePlatform, text: string): string | null =>
    getDb()
      .prepare<[string, string], string>(
        'SELECT id FROM samples WHERE platform = ? AND text_hash = ?',
      )
      .pluck()
      .get(platform, hashOf(text)) ?? null;

  /** Without a day, the reading is from today and only added if the numbers changed. */
  const writeMetrics = (id: string, values: MetricValues, day: string | null): void => {
    const latest = getDb()
      .prepare<[string], MetricValues>(
        'SELECT views, likes, comments, shares FROM sample_metrics WHERE sample_id = ? ORDER BY recorded_on DESC LIMIT 1',
      )
      .get(id);
    const unchanged = METRICS.every((metric) => (latest?.[metric] ?? null) === values[metric]);
    if (day === null ? unchanged : METRICS.every((metric) => values[metric] === null)) return;
    getDb()
      .prepare(
        `INSERT INTO sample_metrics (sample_id, recorded_on, views, likes, comments, shares)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT (sample_id, recorded_on) DO UPDATE SET views = excluded.views,
           likes = excluded.likes, comments = excluded.comments, shares = excluded.shares`,
      )
      .run(id, day ?? localDay(now()), ...METRICS.map((metric) => values[metric]));
  };

  const writeAnalysis = (id: string, analysis: Analysis): void => {
    const { labels, quotes, skeleton } = cleanAnalysis(analysis);
    getDb()
      .prepare('UPDATE samples SET labels = ?, quotes = ?, skeleton = ? WHERE id = ?')
      .run(JSON.stringify(labels), JSON.stringify(quotes), skeleton, id);
  };

  const write = (id: string, input: SampleInput): void => {
    const db = getDb();
    const time = now().toISOString();
    db.prepare(
      `INSERT INTO samples (id, platform, text, text_hash, channel, link, published_on, note,
         manual_result, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET platform = excluded.platform, text = excluded.text,
         text_hash = excluded.text_hash, channel = excluded.channel, link = excluded.link,
         published_on = excluded.published_on, note = excluded.note,
         manual_result = excluded.manual_result,
         updated_at = excluded.updated_at`,
    ).run(
      ...[id, input.platform, input.text.trim(), hashOf(input.text), input.channel.trim()],
      ...[input.link.trim(), input.publishedOn, input.note.trim(), input.manualResult],
      ...[time, time],
    );
    writeAnalysis(id, input.analysis);
    db.prepare('DELETE FROM sample_tags WHERE sample_id = ?').run(id);
    const addTag = db.prepare(
      'INSERT INTO sample_tags (sample_id, position, name) VALUES (?, ?, ?)',
    );
    cleanTags(input.tags).forEach((tag, position) => addTag.run(id, position, tag));
    db.prepare('DELETE FROM sample_media WHERE sample_id = ?').run(id);
    // Images that were deleted while the form was open are left out.
    const addImage = db.prepare(
      `INSERT INTO sample_media (sample_id, position, media_id)
       SELECT ?, ?, id FROM media WHERE id = ? AND kind = 'image'`,
    );
    [...new Set(input.imageIds)].forEach((image, position) => addImage.run(id, position, image));
    writeMetrics(id, input.metrics, input.recordedOn);
  };

  const merged = (old: Sample, input: SampleInput): SampleInput => ({
    ...input,
    id: old.id,
    channel: input.channel.trim() || old.channel,
    link: input.link.trim() || old.link,
    publishedOn: input.publishedOn ?? old.publishedOn,
    note: input.note.trim() || old.note,
    tags: cleanTags([...old.tags, ...input.tags]),
    imageIds: [...new Set([...old.images.map(({ id }) => id), ...input.imageIds])],
    manualResult: input.manualResult ?? old.manualResult,
    analysis: mergeAnalysis(old.analysis, input.analysis),
    // One reading is from one day, so old and new numbers are never mixed.
    ...(old.metrics &&
      METRICS.every((metric) => input.metrics[metric] === null) && {
        metrics: old.metrics,
        recordedOn: null,
      }),
  });

  const check = (input: SampleInput): void => {
    const problems = sampleProblems(input, localDay(now()));
    if (problems.length > 0) throw new CodedError('INVALID_SAMPLE', problems.join(', '));
  };

  return {
    list: () => load(null),
    get,
    findSame,
    transaction: (run) => getDb().transaction(run)(),

    save: (input, merge) =>
      getDb().transaction((): SaveSampleResult => {
        check(input);
        if (input.id !== null) get(input.id);
        const same = findSame(input.platform, input.text);
        if (same !== null && same !== input.id) {
          if (!merge || input.id !== null) return { status: 'duplicate', id: same };
          const both = merged(get(same), input);
          check(both);
          write(same, both);
          return { status: 'saved', id: same };
        }
        const id = input.id ?? randomUUID();
        write(id, input);
        return { status: 'saved', id };
      })(),

    saveAnalysis: (id, analysis) =>
      getDb().transaction(() => {
        const problems = analysisProblems(analysis, get(id).text);
        if (problems.length > 0) throw new CodedError('INVALID_SAMPLE', problems.join(', '));
        writeAnalysis(id, analysis);
      })(),

    setFavorite(id, favorite) {
      const { changes } = getDb()
        .prepare('UPDATE samples SET favorite = ? WHERE id = ?')
        .run(favorite ? 1 : 0, id);
      if (changes === 0) throw new CodedError('NOT_FOUND', 'Sample not found');
    },

    delete: (id) => void getDb().prepare('DELETE FROM samples WHERE id = ?').run(id),

    textsWithMedia: (mediaId) =>
      getDb()
        .prepare<[string], string>(
          `SELECT DISTINCT s.text FROM samples s JOIN sample_media m ON m.sample_id = s.id
           WHERE m.media_id = ?`,
        )
        .pluck()
        .all(mediaId),
  };
}
