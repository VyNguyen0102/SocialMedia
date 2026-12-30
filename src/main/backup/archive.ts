import { createWriteStream } from 'node:fs';
import { mkdir, readdir, rename, rm, stat, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import yauzl, { type Entry, type ZipFile } from 'yauzl';
import yazl from 'yazl';
import { CodedError } from '../ipc/result';

export interface ZipSource {
  /** Path in the zip, with "/". */
  name: string;
  /** A file on disk, or the content. */
  from: string | Buffer;
}

const SPARE_BYTES = 200 * 1024 * 1024;
const FILES = ['db.sqlite', 'manifest.json', 'secrets.enc', 'assisted-selectors.json'];
const FOLDERS = ['media/', 'avatars/'];
const SYMLINK = 0o120000;

/** All files below a folder, as paths with "/". Hidden files and folders are left out. */
export async function listFiles(folder: string, prefix: string): Promise<string[]> {
  const entries = await readdir(join(folder, prefix), { withFileTypes: true }).catch(() => []);
  const nested = entries
    .filter(({ name }) => !name.startsWith('.'))
    .map((entry) => {
      const path = `${prefix}/${entry.name}`;
      if (entry.isDirectory()) return listFiles(folder, path);
      return entry.isFile() ? [path] : [];
    });
  return (await Promise.all(nested)).flat();
}

/** The target appears only when it is complete. */
export async function writeZip(target: string, sources: ZipSource[]): Promise<void> {
  const partial = `${target}.partial`;
  const zip = new yazl.ZipFile();
  const written = new Promise<void>((resolve, reject) => {
    // yazl reports files it cannot read here, not on its output.
    zip.on('error', reject);
    pipeline(zip.outputStream, createWriteStream(partial)).then(resolve, reject);
  });
  try {
    for (const { name, from } of sources) {
      // Images and videos are compressed already.
      const options = { compress: !name.startsWith('media/') };
      if (typeof from === 'string') zip.addFile(from, name, options);
      else zip.addBuffer(from, name, options);
    }
    zip.end();
    await written;
    await rename(partial, target);
  } catch (err) {
    await rm(partial, { force: true });
    throw err;
  }
}

export function isSafeEntry(name: string): boolean {
  if (name.includes('\\') || name.includes('\0')) return false;
  const segments = name.split('/');
  if (segments.some((part) => part === '' || part.startsWith('.') || part.includes(':')))
    return false;
  return FILES.includes(name) || FOLDERS.some((folder) => name.startsWith(folder));
}

function openZip(path: string): Promise<ZipFile> {
  return new Promise((resolve, reject) =>
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (err, zip) =>
      err ? reject(err) : resolve(zip),
    ),
  );
}

function readEntries(zip: ZipFile): Promise<Entry[]> {
  return new Promise((resolve, reject) => {
    const entries: Entry[] = [];
    zip.on('entry', (entry: Entry) => {
      entries.push(entry);
      zip.readEntry();
    });
    zip.on('end', () => resolve(entries));
    zip.on('error', reject);
    zip.readEntry();
  });
}

function unsafe(): CodedError {
  return new CodedError('BACKUP_UNSAFE', 'The backup contains unsafe paths');
}

function checkEntries(entries: Entry[]): Entry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    const { fileName: name, externalFileAttributes } = entry;
    const mode = (externalFileAttributes >>> 16) & 0o170000;
    const key = name.toLowerCase();
    if (mode === SYMLINK || seen.has(key) || !isSafeEntry(name.replace(/\/$/, '/x')))
      throw unsafe();
    seen.add(key);
    return !name.endsWith('/');
  });
}

async function extract(zip: ZipFile, entry: Entry, target: string): Promise<void> {
  await mkdir(dirname(target), { recursive: true });
  const source = await new Promise<NodeJS.ReadableStream>((resolve, reject) =>
    zip.openReadStream(entry, (err, stream) => (err ? reject(err) : resolve(stream))),
  );
  let size = 0;
  const limit = new Transform({
    transform(chunk: Buffer, _encoding, done) {
      size += chunk.length;
      done(size > entry.uncompressedSize ? new Error('Larger than declared') : null, chunk);
    },
  });
  await pipeline(source, limit, createWriteStream(target, { flags: 'wx' }));
}

/** Checks all names before it writes the first file. Returns the names of the files. */
export async function extractZip(path: string, folder: string): Promise<string[]> {
  let zip: ZipFile;
  try {
    zip = await openZip(path);
  } catch {
    throw new CodedError('NOT_A_BACKUP', 'Not a valid backup file');
  }
  try {
    const entries = await readEntries(zip).then(checkEntries, (err: unknown) => {
      // yauzl refuses some names itself.
      if (/path|fileName/i.test(String(err))) throw unsafe();
      throw err;
    });
    const needed = entries.reduce((sum, entry) => sum + entry.uncompressedSize, SPARE_BYTES);
    const { bavail, bsize } = await statfs(folder);
    if (bavail * bsize < needed) throw new CodedError('DISK_FULL', 'Not enough free disk space');
    for (const entry of entries) await extract(zip, entry, join(folder, entry.fileName));
    return entries.map(({ fileName }) => fileName);
  } catch (err) {
    if (err instanceof CodedError) throw err;
    throw new CodedError('BACKUP_DAMAGED', `The backup is damaged: ${String(err)}`);
  } finally {
    zip.close();
  }
}

export async function exists(path: string): Promise<boolean> {
  return stat(path).then(
    () => true,
    () => false,
  );
}
