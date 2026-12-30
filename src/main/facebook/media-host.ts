import { openAsBlob } from 'node:fs';
import { join } from 'node:path';
import type { MediaItem } from '../../shared/media/types';
import { createRequests, PublishError } from '../platforms/requests';
import type { Fetch } from './graph-client';

export interface MediaHost {
  /** A public address of the file. */
  urlOf(item: MediaItem): Promise<string>;
  /** Deletes the uploads. Never fails. */
  cleanUp(): Promise<void>;
}

export interface MediaHostDeps {
  /** Graph API address with its version. */
  getBase: () => string;
  fetch: Fetch;
  mediaFolder: string;
  pollMs?: number;
  timeoutMs?: number;
  warn?: (message: string) => void;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/**
 * Instagram and Threads only accept addresses of files. A page can keep photos
 * and videos that nobody sees, and gives out addresses for them.
 */
export function createMediaHosts(deps: MediaHostDeps): (pageToken: string) => MediaHost {
  const { getBase, fetch, mediaFolder, pollMs = 5000, timeoutMs = 5 * 60_000 } = deps;
  const { warn = console.warn } = deps;
  return (pageToken) => {
    // With a page token, "me" is the page.
    const page = createRequests(getBase(), pageToken, fetch);
    const uploads: string[] = [];

    const upload = async (path: string, item: MediaItem): Promise<string> => {
      const source = await openAsBlob(join(mediaFolder, item.filePath), { type: item.mime });
      const { id } = await page.post<{ id?: string }>(path, { source, published: 'false' }, false);
      if (id === undefined) throw new PublishError('The upload has no id', 'MEDIA_HOST', true);
      uploads.push(id);
      return id;
    };

    return {
      async urlOf(item) {
        if (item.kind === 'image') {
          const id = await upload('me/photos', item);
          // The largest one comes first. Facebook turns all of them into JPEG.
          const { images = [] } = await page.get<{ images?: { source: string }[] }>(id, {
            fields: 'images',
          });
          if (images[0]) return images[0].source;
          throw new PublishError('Facebook gave no address for an image', 'MEDIA_HOST', true);
        }
        const id = await upload('me/videos', item);
        for (let waited = 0; waited <= timeoutMs; waited += pollMs) {
          const { source, status } = await page.get<{
            source?: string;
            status?: { video_status?: string };
          }>(id, { fields: 'source,status' });
          if (status?.video_status === 'error') {
            throw new PublishError('Facebook could not process the video', 'MEDIA_HOST');
          }
          if (source && status?.video_status === 'ready') return source;
          await sleep(pollMs);
        }
        throw new PublishError('Facebook took too long to process the video', 'MEDIA_HOST');
      },
      async cleanUp() {
        for (const id of uploads.splice(0)) {
          await page
            .remove(id)
            .catch((err: unknown) => warn(`Could not delete the upload ${id}: ${String(err)}`));
        }
      },
    };
  };
}
