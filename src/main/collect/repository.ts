import { randomUUID } from 'node:crypto';
import {
  hasNumbers,
  sourceUrl,
  type ScannedPost,
  type ScanOptions,
} from '../../shared/collect/scan';
import type { SamplePlatform } from '../../shared/samples/types';
import type { Db } from '../db/database';
import { hashOf } from '../samples/service';

/** A post with the id of its row. */
export type StoredPost = ScannedPost & { id: string };

export interface RunInput extends ScanOptions {
  accountId: string | null;
  platform: SamplePlatform;
  url: string;
  pageName: string;
}

export interface Run extends RunInput {
  id: string;
  sourceId: string;
}

export interface Source {
  id: string;
  readAt: string;
  /** Number of posts that were seen. */
  known: number;
}

export interface CollectRepository {
  start(input: RunInput): Run;
  /** Writes new and changed posts. */
  savePosts(run: Run, posts: StoredPost[]): void;
  /** Ends the run. saved: ids of the posts that are in the library now. */
  finish(run: Run, saved: string[]): void;
  /** Forgets the run and the posts that only it has seen. */
  discard(run: Run): void;
  /** The run that was not finished when the app closed. */
  unfinished(): { run: Run; posts: StoredPost[] } | null;
  /** What finished runs know about a page; null if it was never read. */
  source(platform: SamplePlatform, url: string): Source | null;
  /** A finished run has seen the post on this page. */
  isKnown(sourceId: string, post: ScannedPost): boolean;
  /** A scan saved this text as a sample before. */
  wasSaved(platform: SamplePlatform, text: string): boolean;
}

export function createCollectRepository(
  getDb: () => Db,
  now: () => Date = () => new Date(),
): CollectRepository {
  const time = (): string => now().toISOString();

  const savePost = (run: Run, post: StoredPost): void => {
    const db = getDb();
    const { id, ...content } = post;
    const hash = hashOf(post.text);
    const known = db
      .prepare<Record<string, string>, string>(
        `SELECT id FROM collected_posts
         WHERE source_id = :source AND
           (id = :id OR (link <> '' AND link = :link) OR (text_hash = :hash AND channel = :channel))
         ORDER BY id = :id DESC LIMIT 1`,
      )
      .pluck()
      .get({ source: run.sourceId, id, link: post.link, hash, channel: post.channel });
    // An earlier run has seen it.
    if (known !== undefined) post.id = known;
    db.prepare(
      `INSERT INTO collected_posts (id, source_id, first_run_id, run_id, platform, channel, link,
         text_hash, post, likes, comments, seen_at)
       VALUES (:id, :source, :run, :run, :platform, :channel, :link, :hash, :post, :likes,
         :comments, :time)
       ON CONFLICT (id) DO UPDATE SET run_id = excluded.run_id, channel = excluded.channel,
         link = excluded.link, text_hash = excluded.text_hash, post = excluded.post,
         likes = excluded.likes, comments = excluded.comments, seen_at = excluded.seen_at`,
    ).run({
      ...{ id: post.id, source: run.sourceId, run: run.id, platform: post.platform, hash },
      ...{ channel: post.channel, link: post.link, post: JSON.stringify(content), time: time() },
      ...{ likes: post.metrics.likes, comments: post.metrics.comments },
    });
  };

  return {
    start: (input) =>
      getDb().transaction((): Run => {
        const db = getDb();
        const sourceId =
          db
            .prepare<[string, string, string, string], string>(
              `INSERT INTO collect_sources (id, platform, url, name) VALUES (?, ?, ?, ?)
               ON CONFLICT (platform, url) DO UPDATE SET name = excluded.name RETURNING id`,
            )
            .pluck()
            .get(randomUUID(), input.platform, sourceUrl(input.url), input.pageName) ?? '';
        const id = randomUUID();
        db.prepare(
          `INSERT INTO collect_runs (id, source_id, account_id, url, percent, max_posts, started_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        ).run(id, sourceId, input.accountId, input.url, input.percent, input.max, time());
        return { ...input, id, sourceId };
      })(),

    savePosts: (run, posts) => getDb().transaction(() => posts.forEach((p) => savePost(run, p)))(),

    finish: (run, saved) =>
      getDb().transaction(() => {
        const db = getDb();
        const mark = db.prepare('UPDATE collected_posts SET saved = 1 WHERE id = ?');
        for (const id of saved) mark.run(id);
        db.prepare('UPDATE collected_posts SET post = NULL WHERE run_id = ?').run(run.id);
        db.prepare('UPDATE collect_runs SET finished_at = ? WHERE id = ?').run(time(), run.id);
        db.prepare('UPDATE collect_sources SET scanned_at = ? WHERE id = ?').run(
          time(),
          run.sourceId,
        );
      })(),

    discard: (run) =>
      getDb().transaction(() => {
        const db = getDb();
        db.prepare('DELETE FROM collected_posts WHERE first_run_id = ?').run(run.id);
        // Posts of earlier runs stay known.
        db.prepare(
          'UPDATE collected_posts SET run_id = first_run_id, post = NULL WHERE run_id = ?',
        ).run(run.id);
        db.prepare('DELETE FROM collect_runs WHERE id = ?').run(run.id);
      })(),

    unfinished() {
      const db = getDb();
      const run = db
        .prepare<[], Run>(
          `SELECT r.id, r.source_id AS sourceId, r.account_id AS accountId, s.platform, r.url,
             s.name AS pageName, r.percent, r.max_posts AS max
           FROM collect_runs r JOIN collect_sources s ON s.id = r.source_id
           WHERE r.finished_at IS NULL ORDER BY r.started_at DESC LIMIT 1`,
        )
        .get();
      if (!run) return null;
      const posts = db
        .prepare<[string], { id: string; post: string }>(
          `SELECT id, post FROM collected_posts WHERE run_id = ? AND post IS NOT NULL
           ORDER BY rowid`,
        )
        .all(run.id)
        .map(({ id, post }) => ({ ...(JSON.parse(post) as ScannedPost), id }));
      return { run, posts };
    },

    source: (platform, url) =>
      getDb()
        .prepare<[string, string], Source>(
          `SELECT id, scanned_at AS readAt,
             (SELECT COUNT(*) FROM collected_posts WHERE source_id = s.id) AS known
           FROM collect_sources s WHERE platform = ? AND url = ? AND scanned_at IS NOT NULL`,
        )
        .get(platform, sourceUrl(url)) ?? null,

    isKnown: (sourceId, { link, channel, text }) =>
      getDb()
        .prepare(
          `SELECT 1 FROM collected_posts p JOIN collect_runs r ON r.id = p.first_run_id
           WHERE p.source_id = :sourceId AND r.finished_at IS NOT NULL AND
             ((p.link <> '' AND p.link = :link) OR (p.text_hash = :hash AND p.channel = :channel))`,
        )
        .get({ sourceId, link, hash: hashOf(text), channel }) !== undefined,

    wasSaved: (platform, text) =>
      getDb()
        .prepare('SELECT 1 FROM collected_posts WHERE saved = 1 AND platform = ? AND text_hash = ?')
        .get(platform, hashOf(text)) !== undefined,
  };
}

export const countWithoutNumbers = (posts: ScannedPost[]): number =>
  posts.filter((post) => !hasNumbers(post)).length;
