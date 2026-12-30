import sharp from 'sharp';
import type { GenerateImagesInput, GenerateImagesResult } from '../../shared/ai/images';
import type { MediaItem } from '../../shared/media/types';
import type { IpcHandlers } from '../ipc/register';
import { CodedError, toIpcResult, toIpcResultAsync } from '../ipc/result';
import type { MediaService } from '../media/service';
import { AiError, toAiFailure, type AiFetch } from './http';
import { generateImages } from './images';
import type { AiRegistry } from './registry';

/** Keeps new images in memory until the user saves some or closes the dialog. */
export interface ImageStudio {
  generate(input: GenerateImagesInput): Promise<GenerateImagesResult>;
  save(session: string, indexes: number[]): Promise<MediaItem[]>;
  /** Stops running requests and drops the images. */
  close(session: string): void;
}

export interface ImageStudioDeps {
  registry: Pick<AiRegistry, 'getConfig'>;
  media: Pick<MediaService, 'importData'>;
  fetch: AiFetch;
  onProgress: (session: string, done: number) => void;
}

interface Session {
  images: Buffer[];
  prompt: string;
  controller: AbortController;
}

const PREVIEW_SIZE = 640;

async function preview(image: Buffer): Promise<string> {
  const size = { width: PREVIEW_SIZE, height: PREVIEW_SIZE, fit: 'inside' } as const;
  const data = await sharp(image).autoOrient().resize(size).webp().toBuffer();
  return `data:image/webp;base64,${data.toString('base64')}`;
}

export function createImageStudio({
  registry,
  media,
  fetch,
  onProgress,
}: ImageStudioDeps): ImageStudio {
  const sessions = new Map<string, Session>();
  const close = (id: string): void => {
    sessions.get(id)?.controller.abort();
    sessions.delete(id);
  };

  return {
    close,

    async generate({ session: id, providerId, prompt, shape, count }) {
      close(id);
      const session: Session = { images: [], prompt, controller: new AbortController() };
      sessions.set(id, session);
      const { signal } = session.controller;
      try {
        const batch = await generateImages(fetch, registry.getConfig(providerId), {
          ...{ prompt, shape, count, signal },
          onProgress: (done) => onProgress(id, done),
        });
        const previews = await Promise.all(batch.images.map(preview));
        session.images = batch.images;
        return { previews, failed: batch.failed, failure: batch.error && toAiFailure(batch.error) };
      } catch (err) {
        if (!(err instanceof AiError)) throw err;
        return { previews: [], failed: count, failure: toAiFailure(err) };
      }
    },

    async save(id, indexes) {
      const session = sessions.get(id);
      if (!session) throw new CodedError('NOT_FOUND', 'The images are gone');
      const items: MediaItem[] = [];
      for (const index of indexes) {
        const image = session.images[index];
        if (!image) throw new CodedError('NOT_FOUND', 'Image not found');
        const words = session.prompt.replace(/[\\/:*?"<>|\s]+/g, ' ').trim();
        const name = `${[...words].slice(0, 40).join('').trim() || 'image'} ${index + 1}`;
        const origin = { source: 'generated', prompt: session.prompt } as const;
        const result = await media.importData(image, name, origin);
        if (result.status === 'rejected') throw new Error(`Could not save: ${result.reason}`);
        items.push(result.item);
      }
      close(id);
      return items;
    },
  };
}

export function createImageHandlers(studio: ImageStudio, onSaved: () => void): IpcHandlers {
  return {
    'images:generate': (_event, input) => toIpcResultAsync(() => studio.generate(input)),
    'images:save': (_event, { session, indexes }) =>
      toIpcResultAsync(async () => {
        const items = await studio.save(session, indexes);
        onSaved();
        return items;
      }),
    'images:close': (_event, { session }) => toIpcResult(() => studio.close(session)),
  };
}
