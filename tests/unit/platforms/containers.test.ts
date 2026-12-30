import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Fetch } from '../../../src/main/facebook/graph-client';
import { createMediaHosts } from '../../../src/main/facebook/media-host';
import { createContainerPublish } from '../../../src/main/platforms/container-publisher';
import { createPublisher } from '../../../src/main/platforms/publisher';
import { PublishError } from '../../../src/main/platforms/requests';
import type { Account } from '../../../src/shared/accounts/types';
import type { MediaItem } from '../../../src/shared/media/types';

const TOKEN = 'user-token-123456';
let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'smm-containers-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const file = (name: string, kind: 'image' | 'video' = 'image'): MediaItem => {
  writeFileSync(join(folder, name), name);
  return { id: name, kind, filePath: name, mime: 'x/y', originalName: name } as MediaItem;
};
const content = (text: string, media: MediaItem[] = [], link = '') => ({ text, link, media });

type Answers = Record<string, unknown>;

/** Answers like Meta's APIs. A path in answers replaces the usual answer. */
function setup(platform: 'instagram' | 'threads', answers: Answers = {}, hasPage = true) {
  const calls: string[] = [];
  let id = 0;
  const statusField = platform === 'instagram' ? 'status_code' : 'status';
  const fetch: Fetch = (address, init = {}) => {
    const url = new URL(address);
    const method = init.method ?? 'GET';
    const path = url.pathname.replace('/v1/', '');
    const fields =
      init.body instanceof FormData
        ? [...init.body.entries()]
            .filter(([name]) => name !== 'access_token')
            .map(([name, value]) => `${name}=${typeof value === 'string' ? value : 'FILE'}`)
        : [];
    if (method !== 'GET') calls.push([method, path, ...fields].join(' '));
    const usual = (): unknown => {
      if (path.endsWith('_limit'))
        return { data: [{ quota_usage: 1, config: { quota_total: 5 } }] };
      if (method === 'POST') return { id: `c${++id}`, uri: 'https://upload.test/up' };
      const asked = url.searchParams.get('fields') ?? '';
      if (asked === 'images') return { images: [{ source: `https://cdn.test/${path}.jpg` }] };
      if (asked === 'source,status') {
        return { source: `https://cdn.test/${path}.mp4`, status: { video_status: 'ready' } };
      }
      if (asked === 'permalink') return { permalink: 'https://post.test/1' };
      return { [statusField]: 'FINISHED' };
    };
    const answer = answers[path] ?? usual();
    const status = (answer as { error?: unknown }).error ? 400 : 200;
    return Promise.resolve(new Response(JSON.stringify(answer), { status }));
  };
  const openHost = createMediaHosts({
    ...{ getBase: () => 'https://graph.test/v1', fetch, mediaFolder: folder, pollMs: 1 },
  });
  const onTokenExpired = vi.fn();
  const publish = createPublisher(
    { getPageToken: () => TOKEN, onTokenExpired, mediaFolder: folder },
    createContainerPublish({
      ...{ platform, fetch, mediaFolder: folder, pollMs: 1, timeoutMs: 20, warn: () => undefined },
      getBase: () => 'https://api.test/v1',
      openHost: (token) => {
        if (!hasPage) throw new PublishError('No page', 'NO_MEDIA_HOST');
        return openHost(token);
      },
    }),
  );
  const account = { id: 'a', name: 'A', externalId: '178' } as Account;
  return { calls, onTokenExpired, publish: publish.bind(null, account) };
}

describe('Instagram', () => {
  it('SOC-37 AC-2: an image', async () => {
    const t = setup('instagram');
    expect(await t.publish(content('Hi', [file('a.png')], 'https://x.com'))).toEqual({
      ...{ ok: true, postId: 'c3', permalink: 'https://post.test/1' },
    });
    expect(t.calls).toEqual([
      'POST me/photos source=FILE published=false',
      'POST 178/media caption=Hi\nhttps://x.com image_url=https://cdn.test/c1.jpg',
      'POST 178/media_publish creation_id=c2',
      'DELETE c1',
    ]);
  });

  it('a video is sent directly, and a carousel keeps its order', async () => {
    const reel = setup('instagram');
    expect(await reel.publish(content('Hi', [file('v.mp4', 'video')]))).toMatchObject({ ok: true });
    expect(reel.calls).toEqual([
      'POST 178/media caption=Hi media_type=REELS upload_type=resumable',
      'POST /up',
      'POST 178/media_publish creation_id=c1',
    ]);
    const t = setup('instagram');
    const media = [file('v.mp4', 'video'), file('a.png')];
    expect(await t.publish(content('Hi', media))).toMatchObject({ ok: true });
    expect(t.calls).toEqual([
      'POST 178/media is_carousel_item=true media_type=VIDEO upload_type=resumable',
      'POST /up',
      'POST me/photos source=FILE published=false',
      'POST 178/media is_carousel_item=true image_url=https://cdn.test/c3.jpg',
      'POST 178/media caption=Hi media_type=CAROUSEL children=c1,c4',
      'POST 178/media_publish creation_id=c5',
      'DELETE c3',
    ]);
  });

  it('AC-3, AC-5: a slow container and a full quota', async () => {
    const slow = setup('instagram', { c1: { status_code: 'IN_PROGRESS' } });
    expect(await slow.publish(content('', [file('v.mp4', 'video')]))).toMatchObject({
      ...{ ok: false, retryable: false, message: 'Instagram processing timed out' },
    });
    const full = setup('instagram', {
      '178/content_publishing_limit': { data: [{ quota_usage: 50, config: { quota_total: 50 } }] },
    });
    expect(await full.publish(content('', [file('a.png')]))).toMatchObject({
      ...{ ok: false, retryable: true, retryAfterMs: 3_600_000 },
      message: 'Instagram daily publishing limit reached',
    });
    expect(full.calls).toEqual([]);
  });

  it('an expired token is reported without the token', async () => {
    const t = setup('instagram', {
      '178/content_publishing_limit': { error: { code: 190, message: `Bad ${TOKEN}` } },
    });
    expect(await t.publish(content('', [file('a.png')]))).toEqual({
      ...{ ok: false, retryable: false, code: '190', message: 'Bad ***' },
    });
    expect(t.onTokenExpired).toHaveBeenCalledWith('a');
  });
});

describe('Threads', () => {
  it('SOC-38 AC-3: text with a link', async () => {
    const t = setup('threads', {}, false);
    expect(await t.publish(content('Hi', [], 'https://x.com'))).toMatchObject({ ok: true });
    expect(t.calls).toEqual([
      'POST 178/threads text=Hi link_attachment=https://x.com media_type=TEXT',
      'POST 178/threads_publish creation_id=c1',
    ]);
  });

  it('files need a page, and AC-5 shows why a video was refused', async () => {
    const without = setup('threads', {}, false);
    expect(await without.publish(content('', [file('a.png')]))).toMatchObject({
      code: 'NO_MEDIA_HOST',
    });
    const t = setup('threads', { c2: { status: 'ERROR', error_message: 'INVALID_DURATION' } });
    expect(await t.publish(content('Hi', [file('v.mp4', 'video')]))).toMatchObject({
      ...{ ok: false, retryable: false, message: 'INVALID_DURATION' },
    });
    expect(t.calls).toEqual([
      'POST me/videos source=FILE published=false',
      'POST 178/threads text=Hi media_type=VIDEO video_url=https://cdn.test/c1.mp4',
      'DELETE c1',
    ]);
  });
});
