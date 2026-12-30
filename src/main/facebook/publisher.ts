import { openAsBlob } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Account } from '../../shared/accounts/types';
import type { MediaItem } from '../../shared/media/types';
import { UNKNOWN_RESULT, type PublishResult } from '../../shared/scheduler/types';
import { withLink, type PostContent } from '../posts/resolve-content';
import type { Fetch } from './graph-client';
import type { GraphConfig } from './graph-config';

export interface PublisherDeps {
  getConfig: () => GraphConfig;
  fetch: Fetch;
  /** Null if no readable token is stored. */
  getPageToken: (account: Account) => string | null;
  /** The page has to be connected again. */
  onTokenExpired: (accountId: string) => void;
  /** Why the page would refuse the content; null if it is fine. */
  checkContent?: (account: Account, content: PostContent) => string | null;
  /** The userData/media folder. */
  mediaFolder: string;
  /** Videos from this size on are sent in parts. */
  resumableBytes?: number;
  warn?: (message: string) => void;
}

export type FacebookPublisher = (account: Account, content: PostContent) => Promise<PublishResult>;

const RETRYABLE_CODES = [1, 2, 4, 17, 32, 613];
/** Longer videos are only accepted in parts. */
const LONG_VIDEO_SEC = 20 * 60;
const TOKEN_EXPIRED_CODE = 190;
const TIMEOUT_MS = 60_000;
const UPLOAD_TIMEOUT_MS = 30 * 60_000;
/** Node and Chromium names of errors that happen before a request is sent. */
const NOT_SENT =
  /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ERR_(NAME_NOT_RESOLVED|CONNECTION_REFUSED|INTERNET_DISCONNECTED|ADDRESS_UNREACHABLE|PROXY_CONNECTION_FAILED)/;

class PublishError extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly retryable = false,
  ) {
    super(message);
  }
}

type Fields = Record<string, string | Blob>;
interface Answer {
  id?: string;
  post_id?: string;
  permalink_url?: string;
  video_id?: string;
  upload_session_id?: string;
  start_offset?: string;
  end_offset?: string;
}

function errorDetails(err: unknown): string {
  if (!(err instanceof Error)) return String(err);
  const cause = err.cause as { code?: string } | undefined;
  return `${err.message} ${cause?.code ?? ''}`.trim();
}

export const unknownResult: Extract<PublishResult, { ok: false }> = {
  ...{ ok: false, retryable: false, code: UNKNOWN_RESULT },
  message: 'Unknown result, check the page',
};

/** Publishes to a Facebook page. Never retries by itself. */
export function createFacebookPublisher({
  getConfig,
  fetch,
  getPageToken,
  onTokenExpired,
  checkContent = () => null,
  mediaFolder,
  resumableBytes = 100 * 1024 * 1024,
  warn = console.warn,
}: PublisherDeps): FacebookPublisher {
  const publish = async (
    pageId: string,
    token: string,
    content: PostContent,
  ): Promise<PublishResult> => {
    const { graphBase, version } = getConfig();
    const base = `${graphBase}/${version}`;

    const readAnswer = async (response: Response, final: boolean): Promise<Answer> => {
      const body = (await response.json().catch(() => null)) as
        (Answer & { error?: { message?: string; code?: number } }) | null;
      const { status } = response;
      if (body?.error || status >= 400) {
        const code = body?.error?.code;
        const message = (body?.error?.message ?? `HTTP ${status}`).replaceAll(token, '***');
        const retryable = status >= 500 || (code !== undefined && RETRYABLE_CODES.includes(code));
        throw new PublishError(message, String(code ?? `HTTP_${status}`), retryable);
      }
      if (body === null) {
        if (final) throw new PublishError(unknownResult.message, UNKNOWN_RESULT);
        throw new PublishError('Unexpected answer from Facebook', null, true);
      }
      return body;
    };

    /** final: this call makes the post public, so a lost answer must not be repeated. */
    const post = async (path: string, fields: Fields, final: boolean): Promise<Answer> => {
      const body = new FormData();
      for (const [name, value] of Object.entries(fields)) body.set(name, value);
      body.set('access_token', token);
      const hasFile = Object.values(fields).some((value) => value instanceof Blob);
      let response: Response;
      try {
        const signal = AbortSignal.timeout(hasFile ? UPLOAD_TIMEOUT_MS : TIMEOUT_MS);
        response = await fetch(`${base}/${path}`, { method: 'POST', body, signal });
      } catch (err) {
        const details = errorDetails(err).replaceAll(token, '***');
        if (final && !NOT_SENT.test(details)) {
          throw new PublishError(unknownResult.message, UNKNOWN_RESULT);
        }
        throw new PublishError(`Network error: ${details}`, 'NETWORK', true);
      }
      return readAnswer(response, final);
    };

    /** The post exists already, so a failure here only costs the link. */
    const lookUp = async (id: string, fields: string): Promise<Answer> => {
      const url = new URL(`${base}/${encodeURIComponent(id)}`);
      url.search = new URLSearchParams({ fields, access_token: token }).toString();
      try {
        const signal = AbortSignal.timeout(TIMEOUT_MS);
        return await readAnswer(await fetch(url.href, { signal }), false);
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

  return async (account, content) => {
    const token = getPageToken(account);
    try {
      if (token === null || account.externalId === null) {
        onTokenExpired(account.id);
        throw new PublishError('Page token missing, reconnect the page', 'TOKEN_MISSING');
      }
      const problem = checkContent(account, content);
      if (problem !== null) throw new PublishError(problem, 'VIDEO_RULES');
      for (const { filePath, originalName } of content.media) {
        const found = await stat(join(mediaFolder, filePath)).catch(() => null);
        if (!found) throw new PublishError(`Media file missing: ${originalName}`, 'MEDIA_MISSING');
      }
      return await publish(account.externalId, token, content);
    } catch (err) {
      if (!(err instanceof PublishError)) throw err;
      if (err.code === String(TOKEN_EXPIRED_CODE)) onTokenExpired(account.id);
      return { ok: false, retryable: err.retryable, code: err.code, message: err.message };
    }
  };
}
