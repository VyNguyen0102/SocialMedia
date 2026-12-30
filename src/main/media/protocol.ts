import { createReadStream } from 'node:fs';
import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { CustomScheme } from 'electron';
import { MIME_TYPES } from './image-format';
import { posterFile, thumbnailFile } from './service';
import { VIDEO_MIME_TYPES } from './video';

export const MEDIA_SCHEME: CustomScheme = {
  scheme: 'media',
  privileges: { standard: true, secure: true, stream: true },
};

const TYPES: Record<string, string> = { ...MIME_TYPES, ...VIDEO_MIME_TYPES };
// The name is the hash of the content, so it never changes.
const CACHE = { 'Cache-Control': 'max-age=31536000, immutable' };

/** Sends the asked part of a video, so the player can jump and nothing big is in memory. */
function serveVideo(path: string, size: number, type: string, range: string | null): Response {
  const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(range ?? '') ?? [];
  const start = Number(from ?? 0);
  const end = to ? Math.min(Number(to), size - 1) : size - 1;
  if (start > end) {
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  }
  const headers: Record<string, string> = {
    ...CACHE,
    'Content-Type': type,
    'Accept-Ranges': 'bytes',
    'Content-Length': String(end - start + 1),
  };
  if (from !== undefined) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
  const body = Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream;
  return new Response(body, { status: from === undefined ? 200 : 206, headers });
}

/**
 * Answers media://file/<sha256>.<ext>, media://thumb/<sha256> and
 * media://poster/<sha256>. Only names with exactly this form are looked up, so
 * no request can leave the folder.
 */
export async function serveMedia(
  folder: string,
  url: string,
  range: string | null = null,
): Promise<Response> {
  const [, host, name, extension] =
    /^media:\/\/(file|thumb|poster)\/([0-9a-f]{64})(?:\.(jpg|png|webp|gif|mp4|mov|webm))?$/.exec(
      url,
    ) ?? [];
  if (!name || (host === 'file') !== (extension !== undefined)) {
    return new Response(null, { status: 403 });
  }
  const [path, type = ''] = extension
    ? [join(folder, `${name}.${extension}`), TYPES[extension]]
    : host === 'poster'
      ? [posterFile(folder, name), MIME_TYPES.jpg]
      : [thumbnailFile(folder, name), MIME_TYPES.webp];
  try {
    const stats = await lstat(path);
    if (!stats.isFile()) return new Response(null, { status: 403 }); // A link.
    if (type.startsWith('video/')) return serveVideo(path, stats.size, type, range);
    return new Response(new Uint8Array(await readFile(path)), {
      headers: { ...CACHE, 'Content-Type': type },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
