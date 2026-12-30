import { mkdir, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, net, protocol, type CustomScheme } from 'electron';
import type { Account } from '../shared/accounts/types';

const SCHEME = 'smm-avatar';

export const AVATAR_SCHEME: CustomScheme = {
  scheme: SCHEME,
  privileges: { standard: true, secure: true },
};

/** File name only, so a path from the database can never leave the avatars folder. */
const FILE_PATTERN = /^avatars\/([0-9a-f-]{36}\.jpg)$/;

export function avatarFile(avatarPath: string): string {
  const name = FILE_PATTERN.exec(avatarPath)?.[1];
  if (!name) throw new Error('not an avatar path');
  return join(app.getPath('userData'), 'avatars', name);
}

/** Address the renderer can show. It changes when the avatar is replaced. */
export function avatarUrl({ avatarPath }: Account): string | null {
  const name = avatarPath && FILE_PATTERN.exec(avatarPath)?.[1];
  return name ? `${SCHEME}://file/${name}` : null;
}

const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

/** Downloads a picture and returns its path relative to userData. */
export async function saveAvatar(accountId: string, url: string): Promise<string> {
  if (!URL.canParse(url)) throw new Error('Invalid avatar URL');
  const { protocol: scheme } = new URL(url);
  if (scheme !== 'https:' && scheme !== 'http:') throw new Error('Unsupported avatar URL scheme');
  const response = await net.fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const contentLength = Number(response.headers.get('content-length'));
  if (Number.isFinite(contentLength) && contentLength > MAX_AVATAR_BYTES) {
    throw new Error('Avatar too large');
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  if (response.body) {
    const reader = response.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > MAX_AVATAR_BYTES) {
          await reader.cancel();
          throw new Error('Avatar too large');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
  }
  const avatarPath = `avatars/${accountId}.jpg`;
  const file = avatarFile(avatarPath);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.concat(chunks));
  return avatarPath;
}

export async function removeAvatar(avatarPath: string): Promise<void> {
  await rm(avatarFile(avatarPath), { force: true });
}

/** Call after app 'ready'. Serves avatars to the main window's session only. */
export function registerAvatarProtocol(): void {
  protocol.handle(SCHEME, async (request) => {
    try {
      const path = avatarFile(`avatars${new URL(request.url).pathname}`);
      const response = await net.fetch(pathToFileURL(path).href);
      return new Response(response.body, {
        headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'no-store' },
      });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
