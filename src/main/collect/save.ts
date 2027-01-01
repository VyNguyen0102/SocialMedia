import { toSampleInput, type ScannedPost } from '../../shared/collect/scan';
import { CodedError } from '../ipc/result';
import type { SamplesService } from '../samples/service';
import type { CollectRepository, StoredPost } from './repository';

export interface SaveDeps {
  repository: Pick<CollectRepository, 'wasSaved'>;
  samples: Pick<SamplesService, 'findSame' | 'get' | 'save' | 'transaction'>;
}

export interface SavedPosts {
  added: number;
  /** In the library already; got the new numbers. */
  updated: number;
  /** Deleted from the library before, or the library has the text from someone else. */
  skipped: number;
  unsaved: Pick<ScannedPost, 'channel' | 'text'>[];
  /** Ids of the posts that are in the library now. */
  ids: string[];
}

/** Puts posts into the library of samples. Call it inside a transaction. */
export function saveAsSamples({ repository, samples }: SaveDeps, posts: StoredPost[]): SavedPosts {
  const result: SavedPosts = { added: 0, updated: 0, skipped: 0, unsaved: [], ids: [] };
  for (const post of posts) {
    const { channel, text, platform } = post;
    if (post.truncated) {
      result.unsaved.push({ channel, text });
      continue;
    }
    const same = samples.findSame(platform, text);
    const author = same === null ? '' : samples.get(same).channel;
    if (same === null ? repository.wasSaved(platform, text) : author && author !== channel) {
      result.skipped++;
      continue;
    }
    try {
      samples.save(toSampleInput(post), true);
    } catch (err) {
      // Too long, for example.
      if (!(err instanceof CodedError) || err.code !== 'INVALID_SAMPLE') throw err;
      result.unsaved.push({ channel, text });
      continue;
    }
    if (same === null) result.added++;
    else result.updated++;
    result.ids.push(post.id);
  }
  return result;
}
