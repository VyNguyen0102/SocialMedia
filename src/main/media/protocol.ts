import { lstat, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CustomScheme } from 'electron';
import { MIME_TYPES, type ImageFormat } from './image-format';
import { thumbnailFile } from './service';

export const MEDIA_SCHEME: CustomScheme = {
  scheme: 'media',
  privileges: { standard: true, secure: true, stream: true },
};

/**
 * Answers media://file/<sha256>.<ext> and media://thumb/<sha256>. Only names
 * with exactly this form are looked up, so no request can leave the folder.
 */
export async function serveMedia(folder: string, url: string): Promise<Response> {
  const [, host, name, extension] =
    /^media:\/\/(file|thumb)\/([0-9a-f]{64})(?:\.(jpg|png|webp|gif))?$/.exec(url) ?? [];
  if (!name || (host === 'file') !== (extension !== undefined)) {
    return new Response(null, { status: 403 });
  }
  const path = extension ? join(folder, `${name}.${extension}`) : thumbnailFile(folder, name);
  try {
    if (!(await lstat(path)).isFile()) return new Response(null, { status: 403 }); // A link.
    return new Response(new Uint8Array(await readFile(path)), {
      headers: {
        'Content-Type': MIME_TYPES[(extension ?? 'webp') as ImageFormat],
        // The name is the hash of the content, so it never changes.
        'Cache-Control': 'max-age=31536000, immutable',
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}
