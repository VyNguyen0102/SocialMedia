import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { BACKUP_PASSWORD_MIN, type BackupInfo, type ExportResult } from '../../shared/backup/types';
import { openDatabase, type Db } from '../db/database';
import { migrate, SchemaTooNewError, type Migration } from '../db/migrate';
import { CodedError } from '../ipc/result';
import { thumbnailFile } from '../media/service';
import type { Cipher, SecretStore } from '../secrets/store';
import { exists, extractZip, listFiles, writeZip } from './archive';
import { decryptSecrets, encryptSecrets } from './crypto';
import { adaptToComputer } from './staged-data';
import { scheduleRestore, STAGING_FOLDER } from './swap';

const FORMAT_VERSION = 1;
const SELECTORS = 'assisted-selectors.json';

interface Manifest {
  format_version: number;
  app_version: string;
  schema_version: number;
  created_at: string;
  includes_secrets: boolean;
  file_count: number;
}

export interface BackupDeps {
  userData: string;
  appVersion: string;
  getDb: () => Db;
  secrets: Pick<SecretStore, 'exportAll'>;
  cipher: Cipher;
  migrations: Migration[];
  /** A post is being published or written into a page right now. */
  isPosting: () => boolean;
  now?: () => Date;
}

export interface BackupService {
  isBusy(): boolean;
  /** password: also export tokens and keys. */
  export(target: string, password: string | null): Promise<ExportResult>;
  /** Checks a backup and unpacks it next to the app's data. */
  open(path: string): Promise<BackupInfo>;
  /** Drops the backup that open() prepared. */
  close(): Promise<void>;
  /** The next start of the app uses the backup. Changes nothing before. */
  restore(id: string, password: string | null): Promise<void>;
}

function damaged(reason: string): CodedError {
  return new CodedError('BACKUP_DAMAGED', `The backup is damaged: ${reason}`);
}

function newer(): CodedError {
  return new CodedError('BACKUP_TOO_NEW', 'The backup is from a newer app version');
}

function schemaVersion(db: Db): number {
  const version = db
    .prepare<[], number | null>('SELECT MAX(version) FROM schema_migrations')
    .pluck()
    .get();
  return version ?? 0;
}

function parseManifest(text: string): Manifest {
  let data: Partial<Manifest>;
  try {
    data = JSON.parse(text) as Partial<Manifest>;
  } catch {
    throw damaged('manifest');
  }
  const { format_version: format } = data;
  const numbers = [format, data.schema_version, data.file_count];
  const texts = [data.app_version, data.created_at];
  if (
    !numbers.every((value) => Number.isInteger(value) && Number(value) > 0) ||
    !texts.every((value) => typeof value === 'string') ||
    typeof data.includes_secrets !== 'boolean'
  ) {
    throw damaged('manifest');
  }
  if (Number(format) > FORMAT_VERSION) throw newer();
  return data as Manifest;
}

export function createBackupService(deps: BackupDeps): BackupService {
  const { userData, getDb, migrations, cipher, now = () => new Date() } = deps;
  const stagingRoot = join(userData, STAGING_FOLDER);
  let busy = false;
  let prepared: (BackupInfo & { folder: string }) | null = null;

  /** One export or restore at a time. */
  const alone = async <T>(work: () => Promise<T>): Promise<T> => {
    if (busy) throw new CodedError('BACKUP_BUSY', 'Another backup or restore is running');
    busy = true;
    try {
      return await work();
    } finally {
      busy = false;
    }
  };

  /** A copy of the database without secrets, not even in its free pages. */
  const snapshot = async (path: string): Promise<{ version: number; files: string[] }> => {
    await getDb().backup(path);
    const copy = openDatabase(path);
    try {
      copy.prepare('DELETE FROM secrets').run();
      copy.pragma('journal_mode = DELETE');
      copy.exec('VACUUM');
      const media = copy
        .prepare<[], { file: string; poster: string | null; kind: string; sha256: string }>(
          'SELECT file_path AS file, poster_path AS poster, kind, sha256 FROM media',
        )
        .all();
      const avatars = copy
        .prepare<[], string>('SELECT avatar_path FROM accounts WHERE avatar_path IS NOT NULL')
        .pluck()
        .all();
      const files = media.flatMap(({ file, poster, kind, sha256 }) => [
        `media/${file}`,
        ...(poster === null ? [] : [`media/${poster}`]),
        ...(kind === 'image' ? [thumbnailFile('media', sha256)] : []),
      ]);
      return {
        version: schemaVersion(copy),
        files: [...files, ...avatars].map((path) => path.replaceAll('\\', '/')),
      };
    } finally {
      copy.close();
    }
  };

  const checkDatabase = (path: string, manifest: Manifest): void => {
    let db: Db;
    try {
      db = openDatabase(path);
    } catch (err) {
      throw damaged(String(err));
    }
    try {
      if (db.pragma('integrity_check', { simple: true }) !== 'ok') throw damaged('database');
      const version = schemaVersion(db);
      if (version === 0 || version !== manifest.schema_version) throw damaged('schema version');
      migrate(db, migrations);
    } catch (err) {
      if (err instanceof CodedError) throw err;
      if (err instanceof SchemaTooNewError) throw newer();
      throw damaged(String(err));
    } finally {
      db.close();
    }
  };

  const close = async (): Promise<void> => {
    prepared = null;
    await rm(stagingRoot, { recursive: true, force: true });
  };

  return {
    isBusy: () => busy,

    export: (target, password) =>
      alone(async () => {
        if (password !== null && password.length < BACKUP_PASSWORD_MIN) {
          throw new CodedError('WRONG_PASSWORD', 'The password is too short');
        }
        const secrets = password === null ? null : deps.secrets.exportAll();
        const temp = await mkdtemp(join(tmpdir(), 'smm-backup-'));
        try {
          const dbCopy = join(temp, 'db.sqlite');
          const { version, files: expected } = await snapshot(dbCopy);
          const files = [
            ...(await listFiles(userData, 'media')),
            ...(await listFiles(userData, 'avatars')),
            ...((await exists(join(userData, SELECTORS))) ? [SELECTORS] : []),
          ];
          const sources = [
            { name: 'db.sqlite', from: dbCopy },
            ...files.map((name) => ({ name, from: join(userData, name) })),
          ];
          if (secrets && password !== null) {
            const text = await encryptSecrets(secrets.entries, password);
            sources.push({ name: 'secrets.enc', from: join(temp, 'secrets.enc') });
            await writeFile(join(temp, 'secrets.enc'), text);
          }
          const manifest: Manifest = {
            format_version: FORMAT_VERSION,
            app_version: deps.appVersion,
            schema_version: version,
            created_at: now().toISOString(),
            includes_secrets: secrets !== null,
            file_count: sources.length,
          };
          await writeZip(target, [
            { name: 'manifest.json', from: Buffer.from(JSON.stringify(manifest, null, 2)) },
            ...sources,
          ]);
          const included = new Set(files);
          return {
            path: target,
            missingFiles: expected.filter((file) => !included.has(file)).length,
            unreadableSecrets: secrets?.unreadable.length ?? 0,
          };
        } finally {
          await rm(temp, { recursive: true, force: true });
        }
      }),

    open: (path) =>
      alone(async () => {
        await close();
        const id = randomUUID();
        const folder = join(stagingRoot, id);
        await mkdir(folder, { recursive: true });
        try {
          const names = await extractZip(path, folder);
          if (!names.includes('manifest.json')) {
            throw new CodedError('NOT_A_BACKUP', 'The backup has no manifest');
          }
          const manifest = parseManifest(await readFile(join(folder, 'manifest.json'), 'utf8'));
          if (
            names.length - 1 !== manifest.file_count ||
            !names.includes('db.sqlite') ||
            names.includes('secrets.enc') !== manifest.includes_secrets
          ) {
            throw damaged('files');
          }
          const dbPath = join(folder, 'app.db');
          await rename(join(folder, 'db.sqlite'), dbPath);
          checkDatabase(dbPath, manifest);
          const info: BackupInfo = {
            id,
            createdAt: manifest.created_at,
            appVersion: manifest.app_version,
            includesSecrets: manifest.includes_secrets,
          };
          prepared = { ...info, folder };
          return info;
        } catch (err) {
          await close();
          throw err;
        }
      }),

    close: () => alone(close),

    restore: (id, password) =>
      alone(async () => {
        if (prepared?.id !== id) throw new CodedError('NOT_FOUND', 'No such backup');
        const { folder, includesSecrets } = prepared;
        const secrets = includesSecrets
          ? await decryptSecrets(
              await readFile(join(folder, 'secrets.enc'), 'utf8'),
              password ?? '',
            )
          : null;
        // No await from here on, so nothing can start in between.
        if (deps.isPosting()) throw new CodedError('POST_PUBLISHING', 'A post is being published');
        const staged = openDatabase(join(folder, 'app.db'));
        try {
          adaptToComputer(staged, getDb(), secrets, cipher);
          staged.pragma('wal_checkpoint(TRUNCATE)');
        } finally {
          staged.close();
        }
        scheduleRestore(userData, folder, now());
        prepared = null;
      }),
  };
}
