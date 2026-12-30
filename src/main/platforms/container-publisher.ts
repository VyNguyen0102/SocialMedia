import { openAsBlob } from 'node:fs';
import { join } from 'node:path';
import type { MediaItem } from '../../shared/media/types';
import { publishedText } from '../../shared/platforms/limits';
import { UNKNOWN_RESULT } from '../../shared/scheduler/types';
import type { Fetch } from '../facebook/graph-client';
import type { MediaHost } from '../facebook/media-host';
import type { Publish } from './publisher';
import { createRequests, PublishError, unknownResult, type Requests } from './requests';

/** The differences between the two APIs that publish with containers. */
const APIS = {
  instagram: {
    ...{ name: 'Instagram', create: 'media', publish: 'media_publish' },
    ...{ limit: 'content_publishing_limit', textField: 'caption', status: 'status_code' },
    ...{ error: 'status', singleVideo: 'REELS' },
  },
  threads: {
    ...{ name: 'Threads', create: 'threads', publish: 'threads_publish' },
    ...{ limit: 'threads_publishing_limit', textField: 'text', status: 'status' },
    ...{ error: 'error_message', singleVideo: 'VIDEO' },
  },
} as const;

/** Posts that wait for a free place in the daily limit are tried again this often. */
const QUOTA_RETRY_MS = 60 * 60_000;

export interface ContainerPublisherDeps {
  platform: keyof typeof APIS;
  /** API address with its version. */
  getBase: () => string;
  fetch: Fetch;
  /** Throws a PublishError if there is no page that can keep the files. */
  openHost: (token: string) => MediaHost;
  mediaFolder: string;
  pollMs?: number;
  timeoutMs?: number;
  warn?: (message: string) => void;
}

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms));

/** Publishes on Instagram or Threads: prepare a container, wait for it, make it public. */
export function createContainerPublish(deps: ContainerPublisherDeps): Publish {
  const { platform, getBase, fetch, openHost, mediaFolder } = deps;
  const { pollMs = 5000, timeoutMs = 5 * 60_000, warn = console.warn } = deps;
  const api = APIS[platform];

  const checkLimit = async (requests: Requests, userId: string): Promise<void> => {
    const { data } = await requests.get<{
      data?: { quota_usage?: number; config?: { quota_total?: number } }[];
    }>(`${userId}/${api.limit}`, { fields: 'quota_usage,config' });
    const { quota_usage: used = 0, config } = data?.[0] ?? {};
    if (used >= (config?.quota_total ?? Infinity)) {
      const message = `${api.name} daily publishing limit reached`;
      throw new PublishError(message, 'QUOTA', true, QUOTA_RETRY_MS);
    }
  };

  const waitFor = async (requests: Requests, id: string): Promise<void> => {
    for (let waited = 0; waited < timeoutMs; waited += pollMs) {
      const answer = await requests.get<Record<string, string | undefined>>(id, {
        fields: `${api.status},${api.error}`,
      });
      const status = answer[api.status];
      if (status === 'FINISHED') return;
      if (status === 'ERROR' || status === 'EXPIRED') {
        const reason = answer[api.error] || `${api.name} could not process the media`;
        throw new PublishError(reason, 'PROCESSING');
      }
      await sleep(pollMs);
    }
    throw new PublishError(`${api.name} processing timed out`, 'PROCESSING_TIMEOUT');
  };

  return async (userId, token, content) => {
    const requests = createRequests(getBase(), token, fetch);
    await checkLimit(requests, userId);
    let host: MediaHost | null = null;

    const create = async (
      fields: Record<string, string>,
    ): Promise<{ id: string; uri?: string }> => {
      const answer = await requests.post<{ id?: string; uri?: string }>(
        `${userId}/${api.create}`,
        fields,
        false,
      );
      if (answer.id === undefined) throw new PublishError('The container has no id', null, true);
      return { ...answer, id: answer.id };
    };

    const createFor = async (item: MediaItem, extra: Record<string, string>): Promise<string> => {
      const inCarousel = 'is_carousel_item' in extra;
      const video = item.kind === 'video';
      const type = video ? (inCarousel ? 'VIDEO' : api.singleVideo) : 'IMAGE';
      if (video && platform === 'instagram') {
        const { id, uri } = await create({
          ...{ ...extra, media_type: type, upload_type: 'resumable' },
        });
        if (!uri) throw new PublishError('Instagram gave no upload address', null, true);
        const file = await openAsBlob(join(mediaFolder, item.filePath), { type: item.mime });
        await requests.upload(uri, file);
        return id;
      }
      host ??= openHost(token);
      const url = await host.urlOf(item);
      const { id } = await create({
        ...extra,
        // Instagram has no type for images.
        ...((video || platform === 'threads') && { media_type: type }),
        [video ? 'video_url' : 'image_url']: url,
      });
      return id;
    };

    const { media, link } = content;
    const text = publishedText(platform, { ...content, hasMedia: media.length > 0 });
    const textFields: Record<string, string> = text.trim() === '' ? {} : { [api.textField]: text };
    const createPost = async (): Promise<string> => {
      const [first] = media;
      if (!first) {
        if (platform === 'instagram') {
          throw new PublishError('Instagram needs an image or video', 'NEEDS_MEDIA');
        }
        const attached: Record<string, string> = link === '' ? {} : { link_attachment: link };
        return (await create({ ...textFields, ...attached, media_type: 'TEXT' })).id;
      }
      if (media.length === 1) return createFor(first, textFields);
      const children: string[] = [];
      for (const item of media) children.push(await createFor(item, { is_carousel_item: 'true' }));
      for (const child of children) await waitFor(requests, child);
      const fields = { ...textFields, media_type: 'CAROUSEL', children: children.join(',') };
      return (await create(fields)).id;
    };

    try {
      const container = await createPost();
      await waitFor(requests, container);
      const { id } = await requests.post<{ id?: string }>(
        `${userId}/${api.publish}`,
        { creation_id: container },
        true,
      );
      if (id === undefined) throw new PublishError(unknownResult.message, UNKNOWN_RESULT);
      const { permalink = null } = await requests
        .get<{ permalink?: string }>(id, { fields: 'permalink' })
        .catch((err: unknown) => {
          warn(`Could not read the link of post ${id}: ${String(err)}`);
          return {} as { permalink?: string };
        });
      return { ok: true, postId: id, permalink };
    } finally {
      await (host as MediaHost | null)?.cleanUp();
    }
  };
}
