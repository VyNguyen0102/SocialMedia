import { openAsBlob } from 'node:fs';
import { join } from 'node:path';
import type { MediaItem } from '../../shared/media/types';
import { withLink } from '../../shared/platforms/limits';
import { UNKNOWN_RESULT, type PublishResult } from '../../shared/scheduler/types';
import {
  createPublisher,
  type Publish,
  type Publisher,
  type PublisherDeps,
} from '../platforms/publisher';
import {
  createRequests,
  errorDetails,
  PublishError,
  unknownResult,
  type Fields,
} from '../platforms/requests';
import type { Fetch } from './graph-client';
import type { GraphConfig } from './graph-config';

export interface FacebookPublisherDeps extends PublisherDeps {
  getConfig: () => GraphConfig;
  fetch: Fetch;
  /** Videos from this size on are sent in parts. */
  resumableBytes?: number;
  warn?: (message: string) => void;
}

/** Longer videos are only accepted in parts. */
const LONG_VIDEO_SEC = 20 * 60;

interface Answer {
  id?: string;
  post_id?: string;
  permalink_url?: string;
  video_id?: string;
  upload_session_id?: string;
  start_offset?: string;
  end_offset?: string;
}

/** Publishes to a Facebook page. Never retries by itself. */
export function createFacebookPublisher(deps: FacebookPublisherDeps): Publisher {
  const { getConfig, fetch, mediaFolder } = deps;
  const { resumableBytes = 100 * 1024 * 1024, warn = console.warn } = deps;
  const publish: Publish = async (pageId, token, content): Promise<PublishResult> => {
    const { graphBase, version } = getConfig();
    const requests = createRequests(`${graphBase}/${version}`, token, fetch);
    const post = (path: string, fields: Fields, final: boolean): Promise<Answer> =>
      requests.post<Answer>(path, fields, final);

    /** The post exists already, so a failure here only costs the link. */
    const lookUp = async (id: string, fields: string): Promise<Answer> => {
      try {
        return await requests.get<Answer>(encodeURIComponent(id), { fields });
      } catch (err) {
        warn(`Could not read the link of post ${id}: ${errorDetails(err)}`);
        return {};
      }
    };

    const posted = async (id: string | undefined, fields = 'permalink_url') => {
      if (id === undefined) throw new PublishError(unknownResult.message, UNKNOWN_RESULT);
      const { permalink_url: link, post_id: postId } = await lookUp(id, fields);
      const permalink = link ? new URL(link, 'https://www.facebook.com').href : null;
      return { ok: true, postId: postId ?? id, permalink } as const;
    };

    const blobOf = ({ filePath, mime }: MediaItem): Promise<Blob> =>
      openAsBlob(join(mediaFolder, filePath), { type: mime });

    const sendInParts = async (file: Blob, description: string): Promise<string | undefined> => {
      const videos = `${pageId}/videos`;
      const start = await post(
        videos,
        { upload_phase: 'start', file_size: String(file.size) },
        false,
      );
      const session = { upload_session_id: start.upload_session_id ?? '' };
      let [from, to] = [Number(start.start_offset), Number(start.end_offset)];
      while (from < to) {
        const next = await post(
          videos,
          {
            ...{ ...session, upload_phase: 'transfer', start_offset: String(from) },
            video_file_chunk: file.slice(from, to),
          },
          false,
        );
        const nextFrom = Number(next.start_offset);
        if (!(nextFrom > from)) throw new PublishError('Video upload is stuck', null, true);
        [from, to] = [nextFrom, Number(next.end_offset)];
      }
      await post(videos, { ...session, upload_phase: 'finish', description }, true);
      return start.video_id;
    };

    const { media } = content;
    const text = withLink(content, '\n');
    const [first] = media;
    if (!first) {
      if (text.trim() === '') throw new PublishError('Empty post', 'EMPTY_POST');
      const link: Fields = content.link === '' ? {} : { link: content.link };
      const message: Fields = content.text.trim() === '' ? {} : { message: content.text };
      return posted((await post(`${pageId}/feed`, { ...message, ...link }, true)).id);
    }
    if (media.some((item) => item.kind === 'video')) {
      if (media.length > 1) {
        throw new PublishError(
          'Facebook post cannot mix video and images or contain several videos',
          'UNSUPPORTED_MEDIA',
        );
      }
      const file = await blobOf(first);
      const id =
        file.size >= resumableBytes || (first.duration ?? 0) > LONG_VIDEO_SEC
          ? await sendInParts(file, text)
          : (await post(`${pageId}/videos`, { source: file, description: text }, true)).id;
      return posted(id, 'permalink_url,post_id');
    }
    if (media.length === 1) {
      const source = await blobOf(first);
      const answer = await post(`${pageId}/photos`, { source, caption: text }, true);
      return posted(answer.post_id ?? answer.id);
    }
    const fields: Fields = { message: text };
    for (const [index, item] of media.entries()) {
      const source = await blobOf(item);
      const { id } = await post(`${pageId}/photos`, { source, published: 'false' }, false);
      fields[`attached_media[${index}]`] = JSON.stringify({ media_fbid: id });
    }
    return posted((await post(`${pageId}/feed`, fields, true)).id);
  };

  return createPublisher(deps, publish);
}
