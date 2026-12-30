import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import type { Db } from '../db/database';

/** Everything a restore replaces, relative to userData. */
const ITEMS = [
  ...['app.db', 'app.db-wal', 'app.db-shm'],
  ...['media', 'avatars', 'assisted-selectors.json'],
];
const MARKER = 'restore.json';
const KEPT_BACKUPS = 3;

export const STAGING_FOLDER = '.restore-staging';

interface Marker {
  /** ready: nothing was moved yet. replacing: files may be in either place. */
  state: 'ready' | 'replacing';
  staged: string;
  backup: string;
  /** Items that existed before. */
  had: string[];
}

export interface StartResult {
  db: Db;
  /** null: there was nothing to restore. */
  restore: { ok: true } | { ok: false; reason: string } | null;
}

function writeMarker(userData: string, marker: Marker): void {
  const path = join(userData, MARKER);
  writeFileSync(`${path}.tmp`, JSON.stringify(marker));
  renameSync(`${path}.tmp`, path);
}

/** Makes the next start of the app replace its data with a prepared folder. */
export function scheduleRestore(userData: string, staged: string, now: Date): void {
  const time = now.toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '');
  const backup = join(userData, 'backups', `auto-${time}`);
  writeMarker(userData, { state: 'ready', staged, backup, had: [] });
}

const remove = (path: string): void =>
  rmSync(path, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

function putBack(userData: string, { backup, had }: Marker): void {
  for (const item of ITEMS) {
    const [current, saved] = [join(userData, item), join(backup, item)];
    if (existsSync(saved)) {
      remove(current);
      renameSync(saved, current);
    } else if (!had.includes(item)) remove(current);
  }
  remove(backup);
}

function replace(userData: string, { staged, backup, had }: Marker): void {
  mkdirSync(backup, { recursive: true });
  for (const item of had) renameSync(join(userData, item), join(backup, item));
  for (const item of ITEMS) {
    if (existsSync(join(staged, item))) renameSync(join(staged, item), join(userData, item));
  }
}

function removeOldBackups(userData: string): void {
  const folder = join(userData, 'backups');
  const names = readdirSync(folder).filter((name) => /^auto-[\d-]+$/.test(name));
  for (const name of names.sort().slice(0, -KEPT_BACKUPS)) remove(join(folder, name));
}

/**
 * Finishes a restore and opens the database. Call it before anything else uses
 * userData. A restore that fails or was interrupted puts the old data back; if
 * even that fails it throws, and the next start tries again.
 */
export function openWithRestore(userData: string, open: () => Db): StartResult {
  const markerPath = join(userData, MARKER);
  const cleanUp = (): void => {
    rmSync(markerPath, { force: true });
    remove(join(userData, STAGING_FOLDER));
  };
  if (!existsSync(markerPath)) {
    cleanUp();
    return { db: open(), restore: null };
  }

  const marker = JSON.parse(readFileSync(markerPath, 'utf8')) as Marker;
  if (marker.state === 'replacing') {
    putBack(userData, marker);
    cleanUp();
    return { db: open(), restore: { ok: false, reason: 'The restore was interrupted' } };
  }

  const replacing: Marker = {
    ...marker,
    state: 'replacing',
    had: ITEMS.filter((item) => existsSync(join(userData, item))),
  };
  writeMarker(userData, replacing);
  let db: Db;
  try {
    replace(userData, replacing);
    db = open();
  } catch (err) {
    putBack(userData, replacing);
    cleanUp();
    const reason = err instanceof Error ? err.message : String(err);
    return { db: open(), restore: { ok: false, reason } };
  }
  cleanUp();
  removeOldBackups(userData);
  return { db, restore: { ok: true } };
}
