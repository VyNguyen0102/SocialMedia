import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFacebookPublisher } from '../../../src/main/facebook/publisher';
import type { Account } from '../../../src/shared/accounts/types';
import type { MediaItem } from '../../../src/shared/media/types';

const TOKEN = 'page-token-1234567890';
const LINK = 'https://www.facebook.com/42/posts/7';
const account = { id: 'a', name: 'Page', externalId: '42' } as Account;

let folder: string;
beforeEach(() => {
  folder = mkdtempSync(join(tmpdir(), 'smm-publisher-'));
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const file = (name: string, kind: 'image' | 'video' = 'image', content = name): MediaItem => {
  writeFileSync(join(folder, name), content);
  const mime = kind === 'image' ? 'image/png' : 'video/mp4';
  return { id: name, kind, filePath: name, mime, originalName: name } as MediaItem;
};

interface Call {
  method: string;
  path: string;
  fields: Record<string, FormDataEntryValue>;
}
type Answer = (call: Call) => unknown;

/** Answers posts with the given function, and every GET with the link. */
function setup(
  answer: Answer,
  options: { token?: string | null; resumableBytes?: number; problem?: string } = {},
) {
  const calls: Call[] = [];
  const onTokenExpired = vi.fn();
  const publish = createFacebookPublisher({
    getConfig: () => ({ graphBase: 'https://graph.test', version: 'v26.0' }) as never,
    getPageToken: () => (options.token === undefined ? TOKEN : options.token),
    onTokenExpired,
    mediaFolder: folder,
    checkContent: () => options.problem ?? null,
    warn: () => undefined,
    ...(options.resumableBytes === undefined ? {} : { resumableBytes: options.resumableBytes }),
    fetch: async (address, init) => {
      const url = new URL(address);
      const fields = Object.fromEntries((init?.body as FormData | undefined)?.entries() ?? []);
      const path = url.pathname.replace('/v26.0/', '');
      const call = { method: init?.method ?? 'GET', path, fields };
      calls.push(call);
      const body = call.method === 'GET' ? { permalink_url: LINK } : await answer(call);
      return body instanceof Response ? body : new Response(JSON.stringify(body));
    },
  });
  const posts = () => calls.filter(({ method }) => method === 'POST');
  return { publish, posts, onTokenExpired };
}
const content = (text: string, link = '', media: MediaItem[] = []) => ({ text, link, media });
const graphError = (code: number, status = 400) =>
  new Response(JSON.stringify({ error: { message: `Bad ${TOKEN}`, code } }), { status });

describe('publishing to a page', () => {
  it('text with a link', async () => {
    const t = setup(() => ({ id: '42_7' }));
    expect(await t.publish(account, content('Hi', 'https://x.com'))).toEqual({
      ...{ ok: true, postId: '42_7', permalink: LINK },
    });
    expect(t.posts()).toEqual([
      {
        method: 'POST',
        path: '42/feed',
        fields: { message: 'Hi', link: 'https://x.com', access_token: TOKEN },
      },
    ]);
  });

  it('one image, with the link in its text', async () => {
    const t = setup(() => ({ id: '9', post_id: '42_9' }));
    const result = await t.publish(account, content('Hi', 'https://x.com', [file('a.png')]));
    expect(result).toMatchObject({ ok: true, postId: '42_9' });
    expect(t.posts()).toMatchObject([
      { path: '42/photos', fields: { caption: 'Hi\nhttps://x.com' } },
    ]);
  });

  it('several images in order', async () => {
    let next = 0;
    const t = setup(() => ({ id: String(++next) }));
    await t.publish(account, content('Hi', '', [file('a.png'), file('b.png')]));
    expect(t.posts().map(({ path }) => path)).toEqual(['42/photos', '42/photos', '42/feed']);
    expect(t.posts()[0]?.fields['published']).toBe('false');
    expect(t.posts()[2]?.fields).toMatchObject({
      'attached_media[0]': '{"media_fbid":"1"}',
      'attached_media[1]': '{"media_fbid":"2"}',
    });
  });

  it('a video at once, and a big one in parts', async () => {
    const small = setup(() => ({ id: 'v1' }));
    expect(await small.publish(account, content('Hi', '', [file('a.mp4', 'video')]))).toMatchObject(
      { ok: true, postId: 'v1' },
    );
    expect(small.posts()).toMatchObject([{ path: '42/videos', fields: { description: 'Hi' } }]);

    const parts: string[] = [];
    const big = setup(
      async ({ fields }) => {
        if (fields['upload_phase'] === 'start') {
          return { video_id: 'v2', upload_session_id: 's', start_offset: '0', end_offset: '4' };
        }
        if (fields['upload_phase'] === 'finish') return { success: true };
        parts.push(await (fields['video_file_chunk'] as File).text());
        return parts.length === 1
          ? { start_offset: '4', end_offset: '6' }
          : { start_offset: '6', end_offset: '6' };
      },
      { resumableBytes: 6 },
    );
    const result = await big.publish(
      account,
      content('Hi', '', [file('b.mp4', 'video', 'abcdef')]),
    );
    expect(result).toMatchObject({ ok: true, postId: 'v2' });
    expect(parts).toEqual(['abcd', 'ef']);
  });
});

describe('refused before anything is sent', () => {
  it.each([
    ['empty post', () => content(' '), 'Empty post'],
    [
      'missing file',
      () => content('Hi', '', [{ ...file('a.png'), filePath: 'gone.png' }]),
      'Media file missing: a.png',
    ],
    [
      'video with an image',
      () => content('Hi', '', [file('a.png'), file('a.mp4', 'video')]),
      'Facebook post cannot mix video and images or contain several videos',
    ],
  ])('%s', async (_name, input, message) => {
    const t = setup(() => ({ id: '1' }));
    expect(await t.publish(account, input())).toMatchObject({
      ...{ ok: false, retryable: false, message },
    });
    expect(t.posts()).toEqual([]);
  });

  it('SOC-24 TC-26: content that breaks a rule', async () => {
    const t = setup(() => ({ id: '1' }), { problem: 'Too long' });
    expect(await t.publish(account, content('Hi'))).toMatchObject({
      ...{ ok: false, retryable: false, message: 'Too long' },
    });
    expect(t.posts()).toEqual([]);
  });

  it('no token', async () => {
    const t = setup(() => ({ id: '1' }), { token: null });
    expect(await t.publish(account, content('Hi'))).toMatchObject({
      ...{ ok: false, retryable: false, message: 'Page token missing, reconnect the page' },
    });
    expect(t.onTokenExpired).toHaveBeenCalledWith('a');
    expect(t.posts()).toEqual([]);
  });
});

describe('errors', () => {
  const failWith = (error: Error) => () => Promise.reject(error);

  it.each([
    ['rate limit', () => graphError(613), true, '613'],
    ['Facebook is down', () => new Response('<html>', { status: 503 }), true, 'HTTP_503'],
    ['refused content', () => graphError(368), false, '368'],
    ['no network', failWith(new Error('net::ERR_INTERNET_DISCONNECTED')), true, 'NETWORK'],
    ['lost answer', failWith(new Error('net::ERR_CONNECTION_RESET')), false, 'UNKNOWN_RESULT'],
    ['unreadable answer', () => new Response('oops'), false, 'UNKNOWN_RESULT'],
  ])('%s', async (_name, answer, retryable, code) => {
    const result = await setup(answer).publish(account, content('Hi'));
    expect(result).toMatchObject({ ok: false, retryable, code });
    expect(JSON.stringify(result)).not.toContain(TOKEN);
  });

  it('a lost answer before the last step can be repeated', async () => {
    const t = setup(failWith(new Error('net::ERR_CONNECTION_RESET')));
    const images = [file('a.png'), file('b.png')];
    expect(await t.publish(account, content('Hi', '', images))).toMatchObject({
      ...{ retryable: true, code: 'NETWORK' },
    });
  });

  it('an expired token stops the page', async () => {
    const t = setup(() => graphError(190));
    expect(await t.publish(account, content('Hi'))).toMatchObject({ retryable: false });
    expect(t.onTokenExpired).toHaveBeenCalledWith('a');
  });
});
