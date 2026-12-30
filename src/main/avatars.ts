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

/** Downloads a picture and returns its path relative to userData. */
export async function saveAvatar(accountId: string, url: string): Promise<string> {
  const response = await net.fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const avatarPath = `avatars/${accountId}.jpg`;
  const file = avatarFile(avatarPath);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, Buffer.from(await response.arrayBuffer()));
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
