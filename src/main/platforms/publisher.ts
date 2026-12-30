import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import type { Account } from '../../shared/accounts/types';
import type { PublishResult } from '../../shared/scheduler/types';
import type { PostContent } from '../posts/resolve-content';
import { PublishError } from './requests';

export interface PublisherDeps {
  /** Null if no readable token is stored. */
  getPageToken: (account: Account) => string | null;
  /** The account has to be connected again. */
  onTokenExpired: (accountId: string) => void;
  /** Why the platform would refuse the content; null if it is fine. */
  checkContent?: (account: Account, content: PostContent) => string | null;
  /** The userData/media folder. */
  mediaFolder: string;
}

export type Publisher = (account: Account, content: PostContent) => Promise<PublishResult>;

/** Publishes with a token to the user or page with this id. May throw a PublishError. */
export type Publish = (id: string, token: string, content: PostContent) => Promise<PublishResult>;

const TOKEN_EXPIRED_CODE = 190;

/** What is the same on every platform: checks before, and errors as results. */
export function createPublisher(
  { getPageToken, onTokenExpired, checkContent = () => null, mediaFolder }: PublisherDeps,
  publish: Publish,
): Publisher {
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
      const { code, message, retryable, retryAfterMs } = err;
      if (code === String(TOKEN_EXPIRED_CODE)) onTokenExpired(account.id);
      return {
        ...{ ok: false, retryable, code, message },
        ...(retryAfterMs !== undefined && { retryAfterMs }),
      };
    }
  };
}
