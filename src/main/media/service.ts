import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { copyFile, mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import sharp from 'sharp';
import {
  MAX_IMAGE_BYTES,
  type BlockingUsage,
  type DeleteMediaResult,
  type ImportResult,
  type MediaItem,
  type MediaSource,
  type RejectReason,
} from '../../shared/media/types';
import type { Db } from '../db/database';
import { CodedError } from '../ipc/result';
import { detectImageFormat, MIME_TYPES } from './image-format';
import { createPoster, looksLikeVideo, probeVideo, readStart, VIDEO_MIME_TYPES } from './video';

const THUMB_SIZE = 320;

// The cache keeps image files open, and Windows cannot delete an open file.
sharp.cache(false);

/** Implemented by the features that show media in posts. */
export interface MediaUsageProvider {
  /**
   * blocking: unfinished posts that need the media. drafts: titles of drafts with it.
   * samples: texts of samples with it.
   */
  getUsage(mediaId: string): { blocking: BlockingUsage[]; drafts: string[]; samples?: string[] };
  /**
   * Removes the media from drafts and leaves its name in finished posts. Runs in
   * the transaction that deletes the media.
   */
  release(media: MediaItem): void;
}

/** How a file came into the library. The default is an upload. */
export interface MediaOrigin {
  source: MediaSource;
  prompt?: string;
  parentId?: string;
}

export interface MediaService {
  /** Newest first. */
  list(): MediaItem[];
  get(id: string): MediaItem;
  /** Copies a file into the library. Never rejects. */
  importFile(path: string, origin?: MediaOrigin): Promise<ImportResult>;
  importData(data: Buffer, name: string, origin: MediaOrigin): Promise<ImportResult>;
  /** Asks for confirmation if drafts or samples would lose the media. */
  delete(id: string, confirmed: boolean): Promise<DeleteMediaResult>;
  setUsageProvider(provider: MediaUsageProvider): void;
}

export interface MediaServiceDeps {
  getDb: () => Db;
  /** The userData/media folder. */
  folder: string;
  createThumbnail?: (data: Buffer) => Promise<Buffer>;
  logError?: (message: string) => void;
}

class RejectedError extends Error {
  constructor(readonly reason: RejectReason) {
    super(reason);
  }
}

const COLUMNS = `id, kind, file_path AS filePath, sha256, mime, width, height, duration, size, source,
  video_codec AS videoCodec, audio_codec AS audioCodec, fps, rotation, poster_path AS posterPath,
  prompt, parent_id AS parentId, original_name AS originalName, created_at AS createdAt`;

// 'error' accepts photos with small format mistakes, but not truncated ones.
const SHARP_OPTIONS = { failOn: 'error' } as const;

/** Reads the whole image, so it also finds damaged files. */
function createWebpThumbnail(data: Buffer): Promise<Buffer> {
  return sharp(data, SHARP_OPTIONS)
    .autoOrient()
    .resize({ width: THUMB_SIZE, height: THUMB_SIZE, fit: 'inside', withoutEnlargement: true })
    .webp()
    .toBuffer();
}

export function thumbnailFile(folder: string, sha256: string): string {
  return join(folder, 'thumbs', `${sha256}.webp`);
}

export function posterFile(folder: string, sha256: string): string {
  return join(folder, 'posters', `${sha256}.jpg`);
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer);
  return hash.digest('hex');
}

export function createMediaService({
  getDb,
  folder,
  createThumbnail = createWebpThumbnail,
  logError = console.error,
}: MediaServiceDeps): MediaService {
  let usageProvider: MediaUsageProvider = {
    getUsage: () => ({ blocking: [], drafts: [] }),
    release: () => undefined,
  };

  // One change at a time: two imports of the same file, or an import during a
  // deletion, would otherwise share and remove each other's files.
  let queue: Promise<unknown> = Promise.resolve();
  const inQueue = <T>(task: () => Promise<T>): Promise<T> => {
    const result = queue.then(task);
    queue = result.catch(() => undefined);
    return result;
  };

  const findBy = (column: 'id' | 'sha256', value: string): MediaItem | undefined =>
    getDb()
      .prepare<[string], MediaItem>(`SELECT ${COLUMNS} FROM media WHERE ${column} = ?`)
      .get(value);

  const get = (id: string): MediaItem => {
    const item = findBy('id', id);
    if (!item) throw new CodedError('NOT_FOUND', 'Media not found');
    return item;
  };

  const removeFiles = (item: { filePath: string; sha256: string }): Promise<unknown> =>
    Promise.all([
      rm(join(folder, item.filePath), { force: true }),
      rm(thumbnailFile(folder, item.sha256), { force: true }),
      rm(posterFile(folder, item.sha256), { force: true }),
    ]);

  const writeInto = async (path: string, data: Buffer): Promise<void> => {
    const temp = join(folder, '.tmp', randomUUID());
    try {
      await writeFile(temp, data);
      await rename(temp, path);
    } finally {
      await rm(temp, { force: true });
    }
  };

  const store = async (data: Buffer, name: string, origin: MediaOrigin): Promise<ImportResult> => {
    if (data.length > MAX_IMAGE_BYTES) throw new RejectedError('FILE_TOO_LARGE');
    const format = detectImageFormat(data);
    if (format === 'other') throw new RejectedError('UNSUPPORTED_FORMAT');
    if (format === null) throw new RejectedError('INVALID_IMAGE');

    const sha256 = createHash('sha256').update(data).digest('hex');
    const existing = findBy('sha256', sha256);
    if (existing) return { name, status: 'duplicate', item: existing };

    let size: { width: number; height: number };
    let thumbnail: Buffer;
    try {
      size = (await sharp(data, SHARP_OPTIONS).metadata()).autoOrient;
      thumbnail = await createThumbnail(data);
    } catch {
      throw new RejectedError('INVALID_IMAGE');
    }

    const files = { filePath: `${sha256}.${format}`, sha256 };
    try {
      await mkdir(join(folder, '.tmp'), { recursive: true });
      await mkdir(join(folder, 'thumbs'), { recursive: true });
      await writeInto(join(folder, files.filePath), data);
      await writeInto(thumbnailFile(folder, sha256), thumbnail);
      const id = randomUUID();
      getDb()
        .prepare(
          `INSERT INTO media (id, kind, file_path, sha256, mime, width, height, size, source,
             prompt, parent_id, original_name, created_at)
           VALUES (?, 'image', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ...[id, files.filePath, sha256, MIME_TYPES[format], size.width, size.height, data.length],
          ...[origin.source, origin.prompt ?? null, origin.parentId ?? null, name],
          new Date().toISOString(),
        );
      return { name, status: 'added', item: get(id) };
    } catch (err) {
      await removeFiles(files);
      throw err;
    }
  };

  /** Copies the file without reading it into memory: videos can be very big. */
  const storeVideo = async (
    path: string,
    name: string,
    origin: MediaOrigin,
  ): Promise<ImportResult> => {
    const temp = join(folder, '.tmp', randomUUID());
    let files: { filePath: string; sha256: string } | undefined;
    try {
      for (const sub of ['.tmp', 'thumbs', 'posters']) {
        await mkdir(join(folder, sub), { recursive: true });
      }
      await copyFile(path, temp);
      const info = await probeVideo(temp);
      if (info === 'other') throw new RejectedError('UNSUPPORTED_FORMAT');
      if (info === null) throw new RejectedError('INVALID_VIDEO');
      const sha256 = await hashFile(temp);
      const existing = findBy('sha256', sha256);
      if (existing) return { name, status: 'duplicate', item: existing };

      let poster: Buffer;
      let thumbnail: Buffer;
      try {
        poster = await createPoster(temp, info);
        thumbnail = await createThumbnail(poster);
      } catch {
        throw new RejectedError('INVALID_VIDEO');
      }
      files = { filePath: `${sha256}.${info.format}`, sha256 };
      await writeInto(thumbnailFile(folder, sha256), thumbnail);
      await writeInto(posterFile(folder, sha256), poster);
      const { size } = await stat(temp);
      await rename(temp, join(folder, files.filePath));
      const id = randomUUID();
      getDb()
        .prepare(
          `INSERT INTO media (id, kind, file_path, sha256, mime, width, height, size, source, prompt,
             original_name, created_at, duration, video_codec, audio_codec, fps, rotation, poster_path)
           VALUES (?, 'video', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          ...[id, files.filePath, sha256, VIDEO_MIME_TYPES[info.format], info.width, info.height],
          ...[
            size,
            origin.source,
            origin.prompt ?? null,
            name,
            new Date().toISOString(),
            info.duration,
            info.videoCodec,
          ],
          ...[info.audioCodec, info.fps, info.rotation, `posters/${sha256}.jpg`],
        );
      return { name, status: 'added', item: get(id) };
    } catch (err) {
      if (files) await removeFiles(files);
      throw err;
    } finally {
      await rm(temp, { force: true });
    }
  };

  const importWith = (name: string, run: () => Promise<ImportResult>): Promise<ImportResult> =>
    inQueue(run).catch((err: unknown) => {
      if (err instanceof RejectedError) return { name, status: 'rejected', reason: err.reason };
      logError(`Could not import ${name}: ${String(err)}`);
      return { name, status: 'rejected', reason: 'IMPORT_FAILED' };
    });

  return {
    list: () =>
      getDb()
        .prepare<[], MediaItem>(`SELECT ${COLUMNS} FROM media ORDER BY created_at DESC, rowid DESC`)
        .all(),
    get,

    importFile(path, origin = { source: 'upload' }) {
      const name = basename(path).normalize('NFC');
      return importWith(name, async () => {
        const start = await readStart(path);
        if (detectImageFormat(start) === null && looksLikeVideo(start, name)) {
          return storeVideo(path, name, origin);
        }
        // Checked first, so a huge file is never read into memory.
        if ((await stat(path)).size > MAX_IMAGE_BYTES) throw new RejectedError('FILE_TOO_LARGE');
        return store(await readFile(path), name, origin);
      });
    },
    importData: (data, name, origin) => importWith(name, () => store(data, name, origin)),

    delete: (id, confirmed) =>
      inQueue(async () => {
        const item = get(id);
        const { blocking, drafts, samples = [] } = usageProvider.getUsage(id);
        if (blocking.length > 0) return { status: 'blocked', usages: blocking };
        if (drafts.length + samples.length > 0 && !confirmed) {
          return { status: 'needs_confirm', drafts, samples };
        }

        const db = getDb();
        db.transaction(() => {
          usageProvider.release(item);
          db.prepare('DELETE FROM media WHERE id = ?').run(id);
        })();
        await removeFiles(item).catch((err: unknown) =>
          logError(`Could not remove the files of ${item.originalName}: ${String(err)}`),
        );
        return { status: 'deleted' };
      }),

    setUsageProvider: (provider) => void (usageProvider = provider),
  };
}
