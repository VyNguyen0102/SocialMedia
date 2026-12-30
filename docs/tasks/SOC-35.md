# SOC-35: Cross-cutting: Export, backup and restore

- Status: Done
- Depends on: [SOC-3](SOC-3.md), [SOC-13](SOC-13.md)
- Spec: v7 (draft)

## Implementation notes

- From SOC-3: secrets with owner_type `app` have owner_id `app`, not null. Where the spec below says "owner_id null for 'app'", use `app`.
- From SOC-2: the settings repository keeps the database it was created with. Create it again, or give it an accessor like the secret store has, when a restore reopens the database.
- The restored data replaces the current data at the next start, not while running. The 3 newest automatic backups are kept.

## Description

Settings > Backup lets the user export all local data to a .smmbackup file and restore it.

BLOCKING DEPENDENCIES (these tasks must be changed to match before this task is built; this task does not work around them)
- SOC-12: proxy secret name is 'proxy.<accountId>' (not 'proxy:<accountId>').
- SOC-16: provider secret name is 'ai-provider.<providerId>' (not 'ai-provider:<id>').
- SOC-7 and SOC-16: accounts.id and ai_providers.id are lowercase UUID strings.
- SOC-7: a pending_cleanup row with kind 'partition_dir' has target = the partition value (for example 'persist:acct-<uuid>'), not a folder path. The startup retry does the full clear (session.fromPartition(target).clearStorageData(), then removal of its folder under userData/Partitions) and deletes the row on success.
- SOC-9: orphan partitions are recorded in pending_cleanup (kind 'partition_dir'), not in the settings key pending_partition_deletions. Partition values are 'persist:acct-<uuid>'.
- SOC-8: accounts.avatar_path is relative to userData, inside userData/avatars/.
- SOC-24: media.poster_path is relative to userData/media, inside userData/media/posters/.
- SOC-2: IpcErrorCode gets 'RESTORE_IN_PROGRESS', 'EXPORT_IN_PROGRESS' and 'UPDATE_IN_PROGRESS'. Main startup runs the restore recovery check (see RECOVERY ON START) before the DB is opened.
- SOC-5: 'Restart and install' takes the shared exclusive-operation guard (see EXCLUSIVE OPERATIONS).
- SOC-36/37/38: each platform module exposes requiredTokenSecretName(account) for auth_mode 'api' accounts (Facebook: 'fb.page.<external_id>', owner_type 'account', owner_id = account id).

PATH RULES
- media.file_path and media.poster_path are relative to userData/media. Thumbnails are userData/media/thumbs/<sha256>.webp (SOC-13). Posters are in userData/media/posters/.
- accounts.avatar_path is relative to userData, inside userData/avatars/.
- userData/media/.tmp (in-progress imports) is never exported, never restored and never replaced.
- The ComfyUI workflow JSON is provider config in ai_providers.options (SOC-21). It survives the round trip inside db.sqlite.
- Secret matching uses natural keys for accounts, so a reused or colliding id can never move a token to another account.

WHAT IS EXPORTED
- Included: db.sqlite (snapshot), manifest.json, secrets.enc (only when tokens are included), media/** except media/.tmp, avatars/**, and assisted-selectors.json (SOC-15 override) when it exists.
- Excluded: media/.tmp, Partitions/ and all browser session data (cookies, local storage, cache), logs/, backups/, .restore-staging/, .restore-old/, db.sqlite-wal and db.sqlite-shm, Electron caches and every other file not listed as included.

SECRET NAMES THAT EMBED AN OWNER ID
- Every secret name must pass the SOC-3 rule ^[a-z0-9_.-]{1,64}$. The separator between prefix and owner id is '.'.
- Names with an owner id: 'proxy.<accountId>' and 'ai-provider.<providerId>' (full lowercase UUID, no shortening or hashing).
- When an account secret is re-keyed (step 8), every occurrence of the old account id in its name is replaced with the new id, in the same write as the owner_id change. The new name is checked against the SOC-3 rule before writing; a failure is a step 8 error (rollback). Provider secrets are only kept when the UUID is identical, so their names never change.

EXCLUSIVE OPERATIONS
- A main-process guard allows one of export, restore and update-install at a time. A restore holds it from the open dialog until relaunch or abort. An export holds it until the zip is renamed or deleted.
- Starting export or restore while a restore runs returns { ok: false, error: { code: 'RESTORE_IN_PROGRESS', message: 'Restore in progress' } }.
- Starting export or restore while an export runs returns code 'EXPORT_IN_PROGRESS', message 'Export in progress'.
- Starting a restore while SOC-5 update-install runs (including its wait for publishes) returns code 'UPDATE_IN_PROGRESS', message 'An update is being installed. Try again after it finishes.'
- SOC-5 'Restart and install' while a restore runs returns 'RESTORE_IN_PROGRESS'. So the restore's scheduler pause and resume never overlaps SOC-5's.

EXPORT
- 'Export backup' opens dialog.showSaveDialog. Cancel writes nothing and shows no error. In non-packaged builds SMM_TEST_SAVE_PATH, when set, is used as the path and the dialog is skipped (e2e); packaged builds ignore it.
- The zip is written to <target>.partial in the same folder, then renamed to the target. On any error (for example ENOSPC) the .partial file is deleted, no target file exists and the error is shown.
- db.sqlite: a snapshot made with the better-sqlite3 backup API into a temp file. On that copy: DELETE FROM secrets, then VACUUM, with journal_mode DELETE, so no deleted ciphertext pages and no -wal file are shipped. safeStorage ciphertext only works on the machine that made it.
- Files: the list is the files on disk in media/ (without .tmp), avatars/ and assisted-selectors.json when export starts. A file that is gone when it is read (ENOENT) is skipped. Paths referenced by the snapshot (media.file_path, media.poster_path, media/thumbs/<sha256>.webp of image media, accounts.avatar_path) that are not in the zip at the end are counted as missing. If N > 0, the export still completes and the user sees 'N files were missing and not included'.
- manifest.json: format_version (currently 1), app_version, schema_version, created_at, includes_secrets, file_count. file_count = number of file entries in the zip other than manifest.json (directory entries not counted).
- Secrets are excluded by default. With 'Include tokens and API keys' checked, the user types a password twice (min 8 chars, both equal), else export is blocked with 'Password must be at least 8 characters' or 'Passwords do not match'. All secrets are read in plaintext through the SOC-3 secret store exportAll(). If it reports N unreadable secrets, the export completes without them and the user sees 'N secrets could not be read and were not included'. If exportAll() throws SecureStorageUnavailableError, the export is blocked, nothing is written and the user sees 'Secure storage is unavailable, so tokens and API keys cannot be exported. Uncheck the option to export without them.'
- secrets.enc is JSON: { kdf: 'scrypt', N: 131072, r: 8, p: 1, salt, iv, tag, ciphertext } (binary fields base64). Salt 16 bytes, key 32 bytes, IV 12 bytes, GCM tag 16 bytes. crypto.scrypt uses maxmem = 256 MiB on export and restore. The ciphertext is AES-256-GCM over a JSON array of { owner_type, owner_id, name, value }. No secret value appears in plaintext in any zip entry (compressed or decompressed).

RESTORE LOCK
- The lock blocks new work only. While set, every DB-writing IPC handler returns { ok: false, error: { code: 'RESTORE_IN_PROGRESS', message: 'Restore in progress' } } (SOC-2 handlers never throw) and writes nothing. Service calls that start a new operation throw RestoreInProgressError. New SOC-10 health checks, SOC-17/18 LLM generations, media imports, SOC-32 Telegram sends and scheduler ticks are not started.
- Operations running when the lock was set (publishes, health checks, LLM generations, media imports, Telegram sends, the SOC-25 job runner while it stops) hold an in-flight token taken before the lock. Their result and cancellation writes are allowed until step 4e closes the DB. After 4e every write rejects.

SERVICE STATE RESTORE (on abort or rollback)
- Before pausing or stopping anything, the restore records schedulerWasRunning (true only if the SOC-28 scheduler was running, not paused by the user) and jobRunnerWasRunning (true only if the SOC-25 job runner was running).
- 'Restore services' means, in order: if the DB connection is closed, reopen it as SOC-2 does at startup; release the lock; call scheduler.resume() only if schedulerWasRunning; start the job runner only if jobRunnerWasRunning; release the exclusive guard. Browser tabs closed in 4d are not reopened.
- On success the app relaunches; the scheduler's paused state after relaunch follows SOC-28.

ORPHAN PARTITION CLEANUP
- Orphans are recorded in the SOC-7 pending_cleanup table: kind 'partition_dir', target = partition value (for example 'persist:acct-<uuid>'). The settings key pending_partition_deletions is not used or changed.
- Full clear = session.fromPartition(target).clearStorageData(), then removal of its folder under userData/Partitions.

DISK SPACE
- Free space is read with fs.statfs on the userData volume (bavail * bsize).
- Before extracting (step 1): needed = sum of uncompressed entry sizes from the zip central directory + 200 MiB.
- Before the auto-backup (step 5): needed = size of the current db.sqlite + media/ (without .tmp) + avatars/ + assisted-selectors.json + 200 MiB.
- If free < needed: abort with 'Not enough free disk space. Needed: <X>, available: <Y>. You can delete old auto-backups in <userData>/backups.' (sizes in MB or GB, one decimal). At step 1 nothing has changed; at step 5 services are restored and data is unchanged.

RESTORE (in this order)
0. Take the exclusive guard. Pick the file with dialog.showOpenDialog (in non-packaged builds SMM_TEST_OPEN_PATH bypasses it). Cancel: nothing changes, no error.
1. Validate. All work happens in a new staging dir userData/.restore-staging/<uuid>/ (same volume as userData, so later renames never hit EXDEV). Reject with the reason, delete the staging dir and change nothing, if:
   - the file is not a zip ('Not a valid backup file') or the zip is corrupt ('Backup file is corrupt');
   - an entry path is unsafe ('Backup contains unsafe paths'). Checked on the central directory for all entries before any entry is written. Both '/' and '\' are separators. Unsafe: absolute paths, drive-letter paths (^[A-Za-z]:), UNC paths ('\\server' or '//server'), any '..' segment, empty segments, NUL characters, symlink entries (Unix mode S_IFLNK in external attributes), duplicate names (compared after normalizing separators and lowercasing), entries under media/.tmp/, and entries outside the allowlist: db.sqlite, manifest.json, secrets.enc, assisted-selectors.json, media/**, avatars/**;
   - the first disk space check fails (see DISK SPACE);
   - during extraction an entry writes more bytes than its declared uncompressed size ('Backup file is corrupt');
   - manifest.json is missing ('Manifest missing'), is not valid JSON or misses required fields ('Manifest invalid');
   - manifest.format_version is not a positive integer ('Manifest invalid') or is greater than the supported version 1 ('Backup is from a newer app version');
   - the number of file entries other than manifest.json differs from manifest.file_count ('Backup file is corrupt');
   - includes_secrets is false but secrets.enc exists ('Manifest invalid'); includes_secrets is true but secrets.enc is missing ('Backup file is corrupt');
   - db.sqlite fails PRAGMA integrity_check, has no schema_migrations table, or that table is empty ('Backup database is damaged');
   - MAX(version) from schema_migrations is newer than the app ('Backup is from a newer app version');
   - MAX(version) differs from manifest.schema_version ('Manifest invalid').
2. If includes_secrets:
   - If safeStorage is unavailable, abort with 'Secure storage is unavailable, so tokens and API keys cannot be restored.'
   - Parse secrets.enc before asking for a password. Invalid JSON, kdf not 'scrypt', N/r/p not exactly 131072/8/1, or decoded salt/iv/tag not 16/12/16 bytes: 'Backup file is corrupt'.
   - Ask for the password. Cancel: abort, no error. Wrong password (GCM auth failure): 'Wrong password'.
   - Validate the decrypted payload in memory: a JSON array; each entry has owner_type in 'app' | 'account' | 'provider'; owner_id null for 'app' and a lowercase UUID for 'account' and 'provider'; name passing the SOC-3 rule; value a string; no duplicate (owner_type, owner_id, name). Any failure: 'Backup file is corrupt'.
   Every abort here changes nothing.
3. Confirm dialog 'Current data will be replaced'. Cancel: nothing changes, no error.
4. Quiesce. Any failure restores services (reopening the DB if 4e already closed it) and changes nothing.
   a. If a SOC-15 assisted flow is open, abort with 'Finish or cancel the open assisted post first.'
   b. Record schedulerWasRunning and jobRunnerWasRunning. Set the restore lock.
   c. Pause the scheduler (no-op if paused). Wait up to 120 s for in-flight publishes (as SOC-5 on quit); their results are written. If any still run after 120 s, abort with 'Publishing in progress. Try again in a moment.'
   d. Abort in-flight health checks, LLM generations, media imports and Telegram sends via AbortSignal and await them; stop the job runner if running and await it; close all SOC-9 browser tabs.
   e. Checkpoint the WAL (TRUNCATE) and close the connection so no -wal/-shm files remain.
5. Second disk space check. Then the automatic backup: a raw copy in userData/backups/auto-<YYYYMMDD-HHmmss>/ with the current db.sqlite (secrets rows still safeStorage-encrypted), media/ (without .tmp), avatars/ and assisted-selectors.json when present. Then keep the newest 3 auto-* folders and delete older ones, never deleting a folder named in a restore-incomplete marker. Then read from the closed DB (read-only connection) into memory: all secrets rows as stored, and per account id, platform, auth_mode, external_id, partition. Then write the marker userData/backups/restore-incomplete.json { auto_backup_dir, created_at, state: 'replacing' } (written to a temp file and renamed). Any failure in step 5: delete the partial auto-backup folder, reopen the DB, restore services; data unchanged.
6. Replace by rename only (same volume): move current db.sqlite, media/, avatars/ and assisted-selectors.json into userData/.restore-old/<uuid>/; move the staged db.sqlite, media/, avatars/ and assisted-selectors.json (when in the backup) into place; move .restore-old/<uuid>/media/.tmp back to userData/media/.tmp. If the backup has no assisted-selectors.json, none exists after the restore. Open the restored DB.
7. Run SOC-2 migrations when the restored schema is older than the app.
8. Secrets, written into the restored DB:
   - Backup with secrets: re-encrypt with safeStorage through SOC-3 importAll() (validates every name, writes nothing if one is invalid). Current secrets are not kept.
   - Backup without secrets: current secrets read in step 5 are kept (copied as ciphertext) or dropped:
     - owner_type 'app': always kept.
     - owner_type 'account', current account auth_mode 'browser': kept only when a restored 'browser' account has the same partition value. external_id is ignored for these.
     - owner_type 'account', current account auth_mode 'api': kept only when exactly one restored 'api' account has the same (platform, external_id).
     - A kept account secret is re-keyed: owner_id = matching restored account id, and every occurrence of the old id in its name replaced with the new id. The new name must pass the SOC-3 rule.
     - owner_type 'provider': kept only when restored ai_providers has the same UUID id.
     - All others are dropped.
   - In both cases, every account with auth_mode 'api' whose required token secret (platform requiredTokenSecretName(account); Facebook 'fb.page.<external_id>') is missing gets status token_expired.
9. All personal profiles get status logged_out. For every partition value present before the restore (step 5) and absent from the restored accounts, insert one pending_cleanup row (kind 'partition_dir', target = value). Nothing is cleared yet.
10. Commit point: delete the restore-incomplete marker. If this delete fails, it is handled as a failure in steps 6 to 9.
11. For each pending_cleanup row from step 9, do the full clear and delete the row on success. A failure is logged, the row stays for the SOC-7 startup retry, and the restore continues (no rollback). Delete userData/.restore-old/<uuid>/ and the staging dir (failures logged only).
12. Close the DB, call app.relaunch() and app.exit(0).

ROLLBACK (failure in steps 6 to 10)
- Close the restored DB if open. Remove the restored db.sqlite, media/ (keeping media/.tmp), avatars/ and assisted-selectors.json, and copy those items back from the auto-backup folder (copy, so the auto-backup stays). Delete the marker and .restore-old/<uuid>/, reopen the DB, restore services and show the error. No partition has been cleared, so data and browser sessions equal the auto-backup point.
- If the copy back fails (for example disk full or a locked file on Windows): update the marker to { auto_backup_dir, created_at, state: 'rollback_failed', error }, keep the lock, keep the DB closed and do not restore services. Show 'Restore failed and your previous data could not be put back. A copy is in <auto_backup_dir>. Restart the app to try again.' with one button 'Quit', which calls app.exit(1).

RECOVERY ON START (runs in main before SOC-2 opens the DB)
- If userData/backups/restore-incomplete.json exists (crash during steps 6 to 10, or failed rollback): show 'A restore did not finish. Put back your data from <created_at>?' with 'Put back previous data' (default) and 'Quit'.
- 'Put back previous data' does the same copy back as ROLLBACK. Success: delete the marker, .restore-old/ and .restore-staging/, continue normal startup. Failure: show the error with the auto_backup_dir path, keep the marker and quit.
- 'Quit' quits and keeps the marker.
- Without a marker, leftover .restore-staging/ and .restore-old/ folders are deleted on start.

The staging dir is always deleted when the restore ends (success, abort or rollback).

## Workflow

Export has cancel, missing-file and failure branches; restore has exclusive guard, validation, disk checks, password, quiesce with timeout, auto-backup, a crash-safe marker, rollback that can itself fail, startup recovery, commit point and deferred partition clearing.

```mermaid
flowchart TD
  G0{Exclusive guard free?} -->|no| XB[Reject: restore, export or update in progress]
  G0 -->|yes| A[Open dialog]
  A -->|cancel| XC[Nothing changed]
  A --> P1{Central dir ok, paths safe, free space for extract?}
  P1 -->|no| X[Reject with reason, delete staging, nothing changed]
  P1 -->|yes| V[Extract to userData/.restore-staging]
  V --> B{Manifest, format_version, file_count, secrets.enc presence, DB integrity, schema_migrations, schema ok?}
  B -->|no| X
  B -->|yes| C{Includes secrets?}
  C -->|yes| D[Check safeStorage, parse secrets.enc, ask password]
  D -->|cancel| XC
  D --> E{Decrypt ok and entries valid?}
  E -->|no| X
  E -->|yes| F[Confirm replace]
  C -->|no| F
  F -->|cancel| XC
  F --> AF{Assisted flow open?}
  AF -->|yes| X4[Abort, nothing changed]
  AF -->|no| RS[Record prior service state, set lock, pause scheduler]
  RS --> W{Publishes done within 120 s?}
  W -->|no| SR
  W -->|yes| Q[Abort jobs, stop runner, close tabs, checkpoint and close DB]
  Q -->|error| SR
  Q --> S5{Free space for auto-backup?}
  S5 -->|no| SR
  S5 -->|yes| AB[Auto-backup, keep 3, read secrets and accounts, write marker]
  AB -->|error| SR
  AB --> H[Rename current to .restore-old, staged into place]
  H --> M[Migrations] --> S[Secrets merge or import, token_expired] --> P[Profiles logged_out, pending_cleanup rows]
  P --> CP[Commit: delete marker]
  CP --> CL[Full clear of orphan partitions; failures stay for SOC-7 retry]
  CL --> R[Close DB, relaunch, exit]
  H -->|error| RB[Copy back from auto-backup]
  M -->|error| RB
  S -->|error| RB
  P -->|error| RB
  CP -->|error| RB
  RB -->|ok| RB2[Delete marker, then restore services, show error] --> SR
  RB -->|copy fails| RF[Marker state rollback_failed, keep lock, show path, Quit]
  RF --> ST[Next start: marker found before DB open]
  ST --> ST2{Put back previous data?}
  ST2 -->|yes, ok| ST3[Delete marker, normal startup]
  ST2 -->|fails or Quit| ST4[Keep marker, quit]
  SR[Restore services: reopen DB if closed, release lock, resume scheduler only if it was running, start job runner only if it was running, release guard]
```

## Acceptance criteria

### AC-1

- **Given** data with 5 posts, 10 media (with thumbnails), 3 stored secrets and a file in media/.tmp
- **When** a backup is exported without secrets
- **Then** the zip has db.sqlite, the 10 media files, their media/thumbs files and manifest.json with includes_secrets=false; there is no secrets.enc and no media/.tmp entry; the secrets table in db.sqlite has 0 rows; db.sqlite has no -wal file; no secret plaintext appears in the raw zip bytes or in the decompressed bytes of any entry; no secrets ciphertext blob from the source DB appears in the decompressed db.sqlite bytes (VACUUM removed the free pages)

### AC-2

- **Given** 'Include tokens and API keys' is checked
- **When** the password is shorter than 8 chars, or the two entries differ
- **Then** export is blocked with 'Password must be at least 8 characters' or 'Passwords do not match'; with a valid matching password the export succeeds and the file exists at the chosen path

### AC-3

- **Given** an export with a known password and known secrets
- **When** the zip is inspected
- **Then** no secret value appears in plaintext in the raw zip bytes or in the decompressed bytes of any entry; no source secrets ciphertext blob appears in the decompressed db.sqlite; secrets.enc has kdf='scrypt', N=131072, r=8, p=1, a 16-byte salt, a 12-byte iv, a 16-byte tag and ciphertext; decrypting with scrypt (32-byte key, maxmem 256 MiB) and the right password returns exactly the original secrets without throwing

### AC-4

- **Given** accounts with avatars, image media with thumbnails, a video with a poster frame and a ComfyUI provider whose workflow JSON is in ai_providers.options
- **When** a backup is exported and restored on an empty userData
- **Then** every avatar_path (resolved against userData), media file_path and poster_path (resolved against userData/media) and every thumbnail media/thumbs/<sha256>.webp points to an existing file, and the workflow JSON in ai_providers.options is deep-equal to the original

### AC-5

- **Given** a valid backup and changed current data
- **When** it is restored
- **Then** an auto-backup folder exists before the replace; the repositories return the backup's posts and media; after the restore no restore-incomplete.json, .restore-staging/ or .restore-old/ exists; app.relaunch() and app.exit(0) are called once each

### AC-6

- **Given** a backup with secrets
- **When** a wrong password is entered
- **Then** restore aborts with 'Wrong password' and the DB, folders and secrets are unchanged

### AC-7

- **Given** a backup whose db.sqlite schema_migrations MAX(version) is app schema + 1 and whose manifest says the same
- **When** restore is chosen
- **Then** it is rejected with 'Backup is from a newer app version' and nothing changes

### AC-8

- **Given** a backup at schema version N-1
- **When** it is restored by an app at schema N
- **Then** the restored DB is at schema N and its posts and media are readable through the repositories

### AC-9

- **Given** a file that is not a zip; a corrupt zip; a zip without manifest.json; a malformed manifest; a db.sqlite that fails integrity_check, has no schema_migrations table or has an empty one; or a zip with an unsafe entry ('../evil.txt', '/tmp/evil.txt', '..\evil.txt', 'C:/evil.txt', '\\server\share\evil.txt', a symlink entry, a duplicate name including a case-only duplicate, an entry under media/.tmp/, or an unknown top-level entry such as 'evil.txt')
- **When** restore is chosen
- **Then** it is rejected with 'Not a valid backup file', 'Backup file is corrupt', 'Manifest missing', 'Manifest invalid', 'Backup database is damaged' or 'Backup contains unsafe paths' respectively; for unsafe paths no entry is written at all; current data is unchanged, no file is written outside userData/.restore-staging and the staging dir is deleted

### AC-10

- **Given** a backup with secrets, including 'proxy.<uuid>' and 'ai-provider.<uuid>' names, restored on a machine with a different safeStorage key
- **When** restore completes
- **Then** each secret from the backup is readable through the SOC-3 secret store with its original name and value, every name matches ^[a-z0-9_.-]{1,64}$, no pre-restore secret remains, and every api account without its required token secret has status token_expired

### AC-11

- **Given** current secrets: app secret S0; account secret A for an api fanpage whose (platform, external_id) is in the backup under a different id; account secret B for a fanpage not in the backup; account secret C whose owner_id equals a backup fanpage id that has a different external_id; a logged-in browser profile (external_id set) with proxy secret 'proxy.<oldId>', whose partition value is in the backup under a different id, while another backup browser profile has the same external_id but a different partition; provider secret P 'ai-provider.<uuid>' whose UUID is in the backup; provider secret Q whose provider is not; and a backup without secrets
- **When** it is restored
- **Then** S0 and P are kept unchanged; A is kept with owner_id set to the restored fanpage's id; the proxy secret is kept with owner_id <newId> and name 'proxy.<newId>' of the same-partition profile, and the other profile has no proxy secret; B, C and Q are deleted; the backup fanpage matching C's id has no token and status token_expired; every kept name matches ^[a-z0-9_.-]{1,64}$; kept secrets decrypt to their original values

### AC-12

- **Given** a restore that includes personal profiles, and a current profile whose partition value is not in the backup
- **When** restore completes
- **Then** all restored personal profiles have status logged_out; a pending_cleanup row (kind 'partition_dir', target = the orphan partition value) is written in step 9; the orphan partition gets clearStorageData() and folder removal only after the commit point (marker deleted); its row is then deleted; partitions present in the restored data are not cleared and get no row; the settings key pending_partition_deletions is not changed

### AC-13

- **Given** a running scheduler with an in-flight publish, a running video job, a running health check, an LLM generation, a media import and open browser tabs
- **When** restore reaches the replace step
- **Then** the lock is set, the scheduler is paused, the in-flight publish wrote its result, health check, generation and import are aborted and settled with their cancellation writes stored, the job runner is stopped, all tabs are closed and the DB connection is closed with no -wal or -shm file, all before any file is moved

### AC-14

- **Given** the scheduler and job runner were running before the restore, and writing the auto-backup fails
- **When** restore runs
- **Then** restore aborts with an error, the partial auto-backup folder is deleted, the DB is reopened, the lock is released, scheduler.resume() is called once, the job runner is started again, and the DB and folders are unchanged

### AC-15

- **Given** a failure injected after the DB is moved into place but before media is moved, or while inserting pending_cleanup rows in step 9
- **When** restore runs
- **Then** a dump of all DB tables and the hashes of media/, avatars/ and assisted-selectors.json equal those recorded at the auto-backup point; no partition clear was called; restore-incomplete.json and .restore-old/ do not exist; the DB is reopened and the error is shown

### AC-16

- **Given** 3 auto-backup folders
- **When** 4 more restores run (mocked clock)
- **Then** exactly the 3 newest auto-backup folders remain and the 4 oldest are deleted

### AC-17

- **Given** the export save dialog
- **When** the user cancels it
- **Then** no file and no .partial file is written and no error is shown

### AC-18

- **Given** a write error (for example ENOSPC) during export
- **When** export runs
- **Then** the .partial file is deleted, no target file exists and the error is shown

### AC-19

- **Given** secret export where exportAll() reports 2 unreadable secrets out of 5
- **When** export with secrets completes
- **Then** secrets.enc decrypts to the 3 readable secrets and the user sees '2 secrets could not be read and were not included'

### AC-20

- **Given** the scheduler was running, and a publish is still running 120 s after the restore paused the scheduler
- **When** restore runs
- **Then** it aborts with 'Publishing in progress. Try again in a moment.', the lock is released, scheduler.resume() is called once, no auto-backup is made and data is unchanged

### AC-21

- **Given** an open SOC-15 assisted flow
- **When** restore is confirmed
- **Then** it aborts with 'Finish or cancel the open assisted post first.', the scheduler is not paused and nothing changes

### AC-22

- **Given** the restore lock is set and the DB is still open
- **When** a new DB-writing IPC call arrives (for example save post), and an operation that started before the lock writes its result
- **Then** the IPC call returns { ok: false, error: { code: 'RESTORE_IN_PROGRESS', message: 'Restore in progress' } } without throwing and writes nothing; the in-flight result write succeeds

### AC-23

- **Given** a backup whose manifest.schema_version differs from MAX(version) in its db.sqlite schema_migrations
- **When** restore is chosen
- **Then** it is rejected with 'Manifest invalid' and nothing changes

### AC-24

- **Given** a publish that started before the lock and finishes successfully during the 120 s wait
- **When** restore runs
- **Then** in the DB copied to the auto-backup the post is 'posted' with its permalink and a publish_attempts row, and the restore continues

### AC-25

- **Given** clearing an orphan partition fails after the commit point
- **When** restore runs
- **Then** no rollback happens, the restored data stays, the pending_cleanup row (kind 'partition_dir', target = that value) remains in the restored DB, the failure is logged, and app.relaunch() and app.exit(0) are still called

### AC-26

- **Given** the user paused the scheduler and the job runner is stopped before the restore starts
- **When** the restore aborts in step 4c (publish timeout), aborts in step 5 (auto-backup failure), or rolls back after a failure in steps 6 to 9
- **Then** in each case the lock is released, scheduler.resume() is never called and the scheduler reports paused, the job runner is not started and reports stopped, and data is unchanged

### AC-27

- **Given** a failure in steps 6 to 9 and the copy back from the auto-backup also fails (for example EBUSY on a locked file)
- **When** restore runs
- **Then** the auto-backup folder is unchanged; restore-incomplete.json has state 'rollback_failed', auto_backup_dir and the error; the lock stays set and the DB stays closed; scheduler.resume() and jobRunner.start() are not called; the user sees 'Restore failed and your previous data could not be put back. A copy is in <auto_backup_dir>. Restart the app to try again.' with only a 'Quit' button

### AC-28

- **Given** restore-incomplete.json exists at startup (state 'replacing' after a crash, or 'rollback_failed')
- **When** the app starts
- **Then** before the DB is opened the user is asked 'A restore did not finish. Put back your data from <created_at>?'; 'Put back previous data' makes the DB, media/, avatars/ and assisted-selectors.json equal the auto-backup (media/.tmp kept), deletes the marker, .restore-old/ and .restore-staging/ and continues normal startup; if that copy fails the error with the path is shown, the marker stays and the app quits; 'Quit' keeps the marker; the folder named in the marker is never deleted by auto-backup retention

### AC-29

- **Given** free space on the userData volume is below the needed amount
- **When** restore reaches the check before extraction, or the check before the auto-backup
- **Then** it aborts with 'Not enough free disk space. Needed: <X>, available: <Y>. You can delete old auto-backups in <userData>/backups.'; at the first check nothing was extracted and the scheduler was not paused; at the second check no auto-backup folder exists, the DB is reopened and services are restored; data is unchanged in both cases

### AC-30

- **Given** a backup whose manifest.format_version is 2, or is not a positive integer
- **When** restore is chosen
- **Then** it is rejected with 'Backup is from a newer app version' or 'Manifest invalid' respectively, and nothing changes

### AC-31

- **Given** includes_secrets=true with secrets.enc missing, not valid JSON, with N=1024 or a 15-byte salt, or decrypting with the right password to an entry with owner_type 'user', a name 'proxy:abc', an uppercase owner_id or a duplicate; or includes_secrets=false with a secrets.enc present
- **When** restore is chosen
- **Then** it is rejected with 'Backup file is corrupt' (or 'Manifest invalid' for the includes_secrets=false case) before the confirm dialog; for bad kdf params or sizes no password is asked and scrypt is not called; the scheduler is not paused and nothing changes

### AC-32

- **Given** a valid backup
- **When** the user cancels the open dialog, the password prompt or the confirm dialog
- **Then** no error is shown, the staging dir does not exist afterwards, the lock was never set, the exclusive guard is released and data is unchanged

### AC-33

- **Given** a DB that references 2 media files missing on disk and 1 media file deleted while the export reads files
- **When** export runs
- **Then** the export completes, the zip has none of those 3 files, manifest.file_count equals the number of file entries other than manifest.json, and the user sees '3 files were missing and not included'; a backup whose file_count differs from its entries is rejected on restore with 'Backup file is corrupt'

### AC-34

- **Given** a running restore, a running export, or a SOC-5 update-install waiting on publishes
- **When** export or restore is started, or 'Restart and install' is chosen during a restore
- **Then** during a restore, export and restore return RESTORE_IN_PROGRESS 'Restore in progress' and 'Restart and install' returns RESTORE_IN_PROGRESS; during an export, export and restore return EXPORT_IN_PROGRESS 'Export in progress'; during update-install, restore returns UPDATE_IN_PROGRESS 'An update is being installed. Try again after it finishes.'; the rejected call changes nothing and scheduler.pause/resume are not called by it

### AC-35

- **Given** the scheduler was running and a failure is injected in step 4d after the DB is closed, or in step 4e right after the connection is closed
- **When** restore runs
- **Then** the DB connection is reopened before the lock is released, a repository read and a save-post IPC call succeed afterwards, scheduler.resume() is called once and data is unchanged

### AC-36

- **Given** os.tmpdir() mocked to a different folder than userData
- **When** a valid backup is restored
- **Then** all extracted files are under userData/.restore-staging/<uuid>/, nothing is written under os.tmpdir() by the restore, and every fs.rename call in step 6 has source and destination inside userData

### AC-37

- **Given** restored api accounts: a Facebook fanpage with 'fb.page.<external_id>' present, a Facebook fanpage without it, and an account of a fake api platform whose requiredTokenSecretName secret is missing
- **When** restore completes (with and without secrets)
- **Then** the fanpage with its token keeps its status; the other fanpage and the fake platform account have status token_expired; browser accounts are not set to token_expired

### AC-38

- **Given** safeStorage is unavailable
- **When** an export with tokens is started, or a backup with secrets is restored
- **Then** export is blocked with 'Secure storage is unavailable, so tokens and API keys cannot be exported. Uncheck the option to export without them.' and no file or .partial file exists; restore aborts in step 2 with 'Secure storage is unavailable, so tokens and API keys cannot be restored.' and nothing changes; an export without tokens still succeeds

### AC-39

- **Given** userData with assisted-selectors.json, logs/, backups/auto-*/, Partitions/ and db.sqlite-wal
- **When** a backup is exported and restored, and another backup without assisted-selectors.json is restored
- **Then** the zip has assisted-selectors.json and no entry for logs/, backups/, Partitions/, .restore-staging/, .restore-old/ or -wal/-shm files; after the first restore assisted-selectors.json equals the exported one; after the second restore no assisted-selectors.json exists; both auto-backups contain the assisted-selectors.json that existed before

## Test cases

### TC-1: Export without secrets

- Covers: AC-1
- Precondition: Temp userData seeded with 5 posts, 10 media with thumbnails, 3 secrets and a file in media/.tmp; source secrets ciphertext blobs recorded
- Steps: Export without secrets; scan raw zip bytes for each secret value; unzip every entry and scan its decompressed bytes for each secret value and each source ciphertext blob; read manifest; open db.sqlite; list entries
- Expected: DB, 10 media plus thumbs, manifest includes_secrets=false, no secrets.enc, no media/.tmp entry, no -wal entry, secrets table empty, no secret value and no ciphertext blob found in any raw or decompressed bytes
- Command: `npx vitest run tests/unit/backup/backup.test.ts -t TC-1`

### TC-2: Password rules (UI)

- Covers: AC-2
- Precondition: Non-packaged app launched with SMM_TEST_SAVE_PATH pointing to a temp file, set by the Playwright launch config; open on Settings > Backup
- Steps: Check 'Include tokens and API keys'; enter 7-char password, screenshot; enter mismatched passwords, screenshot; enter valid matching passwords, export, screenshot
- Expected: Length message, then mismatch message, then export success and the file exists at SMM_TEST_SAVE_PATH
- Command: `npx playwright test tests/e2e/backup.spec.ts -g TC-2`

### TC-3: Restore round trip

- Covers: AC-5, AC-12
- Precondition: Backup from seeded data with 2 personal profiles; then posts changed and a third profile added; app.relaunch/app.exit mocked; clearStorageData and folder removal spied; marker deletion (commit point) spied; pending_cleanup inserts spied
- Steps: Restore the backup; inspect pending_cleanup inserts and the restored DB; read pending_partition_deletions; list userData
- Expected: Auto-backup folder exists; repositories return backup posts and media; profiles logged_out; exactly one pending_cleanup row (kind 'partition_dir', target = third profile's partition) inserted before the commit point; only that partition cleared, after the commit point; row deleted afterwards; setting unchanged; no marker, .restore-staging or .restore-old; relaunch and exit called once
- Command: `npx vitest run tests/unit/backup/restore.test.ts -t TC-3`

### TC-4: Wrong password

- Covers: AC-6
- Precondition: Backup with secrets
- Steps: Restore with a wrong password
- Expected: 'Wrong password'; table dump, folder hashes and secrets unchanged
- Command: `npx vitest run tests/unit/backup/restore.test.ts -t TC-4`

### TC-5: Newer schema rejected

- Covers: AC-7
- Precondition: Backup whose db.sqlite schema_migrations and manifest both say app schema + 1
- Steps: Restore
- Expected: Rejected with 'Backup is from a newer app version', data unchanged
- Command: `npx vitest run tests/unit/backup/restore.test.ts -t TC-5`

### TC-6: Encrypted secrets file

- Covers: AC-2, AC-3
- Precondition: Temp userData with 3 known secrets; real crypto.scrypt; source ciphertext blobs recorded
- Steps: Export with password 'correct-horse'; scan raw zip bytes and the decompressed bytes of every entry for each secret value; scan decompressed db.sqlite for each source ciphertext blob; parse secrets.enc; check fields and decoded sizes; decrypt with scrypt maxmem 256 MiB
- Expected: No plaintext and no ciphertext blob found; kdf/N/r/p as specified, salt 16, iv 12, tag 16 bytes; decrypt does not throw; decrypted array equals the original secrets
- Command: `npx vitest run tests/unit/backup/backup.test.ts -t TC-6`

### TC-7: Paths and workflow survive round trip

- Covers: AC-4
- Precondition: Seeded accounts with avatars, images with thumbnails, a video with poster, a ComfyUI provider with workflow JSON in ai_providers.options
- Steps: Export, restore into an empty temp userData, resolve every path with its base, compare workflow JSON
- Expected: All avatar, file, poster and thumbnail paths exist; workflow JSON deep-equal
- Command: `npx vitest run tests/unit/backup/backup.test.ts -t TC-7`

### TC-8: Restore without secrets merges by natural keys

- Covers: AC-11
- Precondition: Current secrets S0, A, B, C, 'proxy.<oldId>', P 'ai-provider.<uuid>' and Q as in AC-11; backup without secrets with the profile's partition under a new id plus a second browser profile with the same external_id and another partition
- Steps: Restore; list secrets with owner_id and name; validate each name with the SOC-3 validator; read each kept secret; read fanpage statuses
- Expected: S0 and P unchanged; A under the restored fanpage id; proxy secret owner_id <newId> and name 'proxy.<newId>' on the same-partition profile, none on the other; B, C, Q deleted; all names pass; kept values equal originals; fanpage matching C's id is token_expired
- Command: `npx vitest run tests/unit/backup/restore.test.ts -t TC-8`

### TC-9: Restore with secrets re-encrypts

- Covers: AC-10
- Precondition: Backup with secrets including 'proxy.<uuid>' and 'ai-provider.<uuid>'; safeStorage mock with a different key than at export; one extra current secret; real SOC-3 importAll()
- Steps: Restore with the right password; list and validate names; read each secret through the secret store
- Expected: No rollback; names and values equal originals; all names pass ^[a-z0-9_.-]{1,64}$; extra current secret gone; api accounts without token are token_expired
- Command: `npx vitest run tests/unit/backup/restore.test.ts -t TC-9`

### TC-10: Rollback on replace failure

- Covers: AC-15
- Precondition: Seeded data with an orphan partition and assisted-selectors.json; hook at the auto-backup point records a dump of all tables and hashes of media/, avatars/ and assisted-selectors.json; partition clear spied; failure injected after the DB is moved into place, before media is moved
- Steps: Restore a valid backup; list userData
- Expected: Error returned; dump and hashes equal the recorded ones; no partition clear called; no marker and no .restore-old; DB reopened
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-10`

### TC-11: Auto-backup failure aborts and resumes running services

- Covers: AC-14
- Precondition: Scheduler and job runner running; scheduler.resume and jobRunner.start spied; auto-backup copy mocked to throw after the first file
- Steps: Restore a valid backup; list userData/backups
- Expected: Error returned; no partial auto-backup folder; DB reopened; lock released; resume and start called once each; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-11`

### TC-12: Quiesce before replace

- Covers: AC-13
- Precondition: Spies on lock, scheduler.pause, health/LLM/import abort signals, jobRunner.stop, browser.closeAll, db.close and the step 6 renames; one of each job running; one in-flight publish that resolves after 1 s
- Steps: Restore a valid backup
- Expected: All spies called and jobs settled before the first step 6 rename; publish result and cancellation writes stored; no -wal or -shm file at that time
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-12`

### TC-13: Auto-backup retention

- Covers: AC-16
- Precondition: 3 existing auto-backup folders
- Steps: Run 4 restores with a mocked clock advancing 1 minute each
- Expected: Exactly the 3 newest folders remain; the 4 oldest are deleted
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-13`

### TC-14: Not a zip or corrupt zip

- Covers: AC-9
- Precondition: A .smmbackup that is a text file, a truncated zip, and a zip whose entry inflates to more bytes than its declared size
- Steps: Restore each
- Expected: 'Not a valid backup file', 'Backup file is corrupt', 'Backup file is corrupt'; staging dir deleted; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-14`

### TC-15: Missing or malformed manifest

- Covers: AC-9
- Precondition: Zip without manifest.json, zip with invalid JSON manifest, zip with manifest missing schema_version
- Steps: Restore each
- Expected: 'Manifest missing', 'Manifest invalid', 'Manifest invalid'; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-15`

### TC-16: DB integrity and schema_migrations failures

- Covers: AC-9
- Precondition: Backups with a corrupted db.sqlite, with a db.sqlite without schema_migrations table, and with an empty schema_migrations table
- Steps: Restore each
- Expected: Each rejected with 'Backup database is damaged'; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-16`

### TC-17: Zip-slip entries including Windows forms

- Covers: AC-9
- Precondition: Zips each with one bad entry placed after valid entries: '../evil.txt', '/tmp/evil.txt', '..\evil.txt', 'C:/evil.txt', '\\server\share\evil.txt'
- Steps: Restore each; search the disk under the test root for evil.txt
- Expected: Each rejected with 'Backup contains unsafe paths'; no entry written at all; no evil.txt anywhere; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-17`

### TC-18: Older schema migrated

- Covers: AC-8
- Precondition: Backup created at schema N-1 with posts and media
- Steps: Restore with an app at schema N
- Expected: Restored DB is at schema N; posts and media readable through repositories
- Command: `npx vitest run tests/unit/backup/restore-migrate.test.ts -t TC-18`

### TC-19: Export dialog cancelled

- Covers: AC-17
- Precondition: dialog.showSaveDialog mocked to return canceled=true; SMM_TEST_SAVE_PATH unset
- Steps: Run export; list the target folder
- Expected: No file and no .partial written; no error returned
- Command: `npx vitest run tests/unit/backup/backup-errors.test.ts -t TC-19`

### TC-20: Export write failure cleans up

- Covers: AC-18
- Precondition: Zip writer mocked to throw ENOSPC after the first entry
- Steps: Run export to a temp path
- Expected: Error returned; no .partial file and no target file exist
- Command: `npx vitest run tests/unit/backup/backup-errors.test.ts -t TC-20`

### TC-21: Unreadable secrets reported

- Covers: AC-19
- Precondition: exportAll() mocked to return 3 secrets and 2 unreadable
- Steps: Export with a valid password; decrypt secrets.enc
- Expected: 3 secrets in secrets.enc; message '2 secrets could not be read and were not included'
- Command: `npx vitest run tests/unit/backup/backup-errors.test.ts -t TC-21`

### TC-22: In-flight publish timeout resumes a running scheduler

- Covers: AC-20
- Precondition: Scheduler running; scheduler.resume spied; a publish promise that never settles; fake timers
- Steps: Restore a valid backup; advance 120 s
- Expected: 'Publishing in progress. Try again in a moment.'; lock released; resume called once; no auto-backup folder; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-22`

### TC-23: Open assisted flow blocks restore

- Covers: AC-21
- Precondition: Assisted service reports an active flow
- Steps: Restore a valid backup
- Expected: 'Finish or cancel the open assisted post first.'; scheduler not paused; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-23`

### TC-24: Lock blocks new writes with IpcResult, allows in-flight results

- Covers: AC-22
- Precondition: An operation holding an in-flight token taken before the lock; restore lock set; DB open
- Steps: Invoke the save-post IPC handler; then let the in-flight operation write its result
- Expected: Handler resolves (no throw) to { ok: false, error: { code: 'RESTORE_IN_PROGRESS', message: 'Restore in progress' } }; posts table unchanged by it; in-flight result row stored
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-24`

### TC-25: Manifest and DB schema mismatch

- Covers: AC-23
- Precondition: Backup whose manifest says schema N-1 but db.sqlite schema_migrations says N
- Steps: Restore
- Expected: Rejected with 'Manifest invalid'; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-25`

### TC-26: Publish finishing during wait is stored as posted

- Covers: AC-24
- Precondition: Fake timers; a fanpage publish started before the lock that resolves with a permalink after 30 s
- Steps: Restore a valid backup; advance 30 s; let the restore reach the auto-backup; open the auto-backup DB copy
- Expected: Post is 'posted' with the permalink and a publish_attempts row; restore continues to relaunch
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-26`

### TC-27: Rollback on step 9 failure clears no partition

- Covers: AC-15
- Precondition: Seeded data with an orphan partition; dump and hashes recorded at the auto-backup point; partition clear spied; failure injected while inserting the pending_cleanup row
- Steps: Restore a valid backup
- Expected: Error returned; dump and hashes equal the recorded ones (no pending_cleanup row for the orphan); no partition clear called; no marker; DB reopened
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-27`

### TC-28: Partition clear failure after commit

- Covers: AC-25
- Precondition: Seeded data with an orphan partition; clearStorageData mocked to throw; app.relaunch/app.exit mocked
- Steps: Restore a valid backup; open the restored DB; query pending_cleanup
- Expected: No rollback; restored posts present; pending_cleanup row (kind 'partition_dir', target = orphan value) remains; error logged; relaunch and exit called once
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-28`

### TC-29: User-paused scheduler stays paused after abort or rollback

- Covers: AC-26
- Precondition: Scheduler paused via the SOC-28 tray action and job runner stopped before each run; resume and start spied; fake timers; scenarios (a) publish never settles, (b) auto-backup throws, (c) failure after DB move
- Steps: For each scenario restore a valid backup (advance 120 s in a); read scheduler and job runner state
- Expected: Each returns its error; lock released; resume never called, scheduler paused; start never called, runner stopped; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-29`

### TC-30: Symlink, duplicate and non-allowlisted entries

- Covers: AC-9
- Precondition: Zips with: a symlink entry 'media/link' (S_IFLNK), 'media/a.png' twice, 'media/a.png' plus 'Media/A.png', 'media/.tmp/x.bin', and a top-level 'evil.txt'
- Steps: Restore each; list userData/.restore-staging
- Expected: Each rejected with 'Backup contains unsafe paths'; no entry written; staging dir deleted; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-30`

### TC-31: Rollback copy-back failure leaves marker

- Covers: AC-27
- Precondition: Seeded data; failure injected after DB move; copy back from auto-backup mocked to throw EBUSY; resume and start spied; dialog spied
- Steps: Restore a valid backup; read restore-incomplete.json; hash the auto-backup folder before and after
- Expected: Marker state 'rollback_failed' with auto_backup_dir and error; auto-backup unchanged; lock still set; DB closed; resume and start not called; dialog text as specified with only 'Quit'
- Command: `npx vitest run tests/unit/backup/restore-recovery.test.ts -t TC-31`

### TC-32: Startup recovery after crash puts data back

- Covers: AC-28
- Precondition: userData after a simulated crash in step 7: marker state 'replacing', restored files in place, .restore-old present, a file in media/.tmp; startup dialog mocked to choose 'Put back previous data'; DB open spied
- Steps: Run the main startup sequence; hash DB, media/, avatars/, assisted-selectors.json
- Expected: Dialog shown before the DB open call; hashes equal the auto-backup; media/.tmp file kept; marker, .restore-old and .restore-staging deleted; DB opened afterwards
- Command: `npx vitest run tests/unit/backup/restore-recovery.test.ts -t TC-32`

### TC-33: Startup recovery failure or Quit keeps marker

- Covers: AC-28
- Precondition: Marker with state 'rollback_failed'; scenario (a) copy back throws, (b) user chooses 'Quit'; app.exit mocked; 4 auto-backup folders where the marker's folder is the oldest
- Steps: Run the startup sequence for each scenario; then run auto-backup retention
- Expected: (a) error with the auto_backup_dir path shown, app quits, marker kept; (b) app quits, marker kept; DB never opened; retention keeps the marker's folder
- Command: `npx vitest run tests/unit/backup/restore-recovery.test.ts -t TC-33`

### TC-34: Free space check before extraction

- Covers: AC-29
- Precondition: fs.statfs mocked to report less free space than the uncompressed size + 200 MiB; scheduler.pause spied
- Steps: Restore a valid backup
- Expected: 'Not enough free disk space. Needed: <X>, available: <Y>. You can delete old auto-backups in <userData>/backups.'; no staging files; pause not called; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-34`

### TC-35: Free space check before auto-backup

- Covers: AC-29
- Precondition: Scheduler running; fs.statfs mocked to pass the first check and fail the second; resume spied
- Steps: Restore a valid backup; list userData/backups
- Expected: Same disk space message; no auto-backup folder; DB reopened; lock released; resume called once; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-35`

### TC-36: Manifest format_version checks

- Covers: AC-30
- Precondition: Backups with format_version 2, 0 and '1'
- Steps: Restore each
- Expected: 'Backup is from a newer app version', 'Manifest invalid', 'Manifest invalid'; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-36`

### TC-37: secrets.enc structure checks before password

- Covers: AC-31
- Precondition: Backups with includes_secrets=true and secrets.enc missing, invalid JSON, N=1024, 15-byte salt; one with includes_secrets=false and secrets.enc present; password prompt and crypto.scrypt spied
- Steps: Restore each
- Expected: 'Backup file is corrupt' for the first four, 'Manifest invalid' for the last; no password prompt and no scrypt call; scheduler not paused; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-37`

### TC-38: Decrypted secret entries validated before confirm

- Covers: AC-31
- Precondition: Backups encrypted with password 'correct-horse' whose payload has one bad entry each: owner_type 'user', name 'proxy:abc', uppercase owner_id, a duplicate entry, and a non-array payload; confirm dialog spied
- Steps: Restore each with the right password
- Expected: Each rejected with 'Backup file is corrupt'; confirm dialog not shown; importAll not called; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-38`

### TC-39: Cancel at each restore dialog

- Covers: AC-32
- Precondition: Backup with secrets; three runs cancelling the open dialog, the password prompt and the confirm dialog; lock spied
- Steps: Run each; list userData/.restore-staging; start an export afterwards
- Expected: No error; no staging dir; lock never set; data unchanged; the following export is not rejected
- Command: `npx vitest run tests/unit/backup/restore.test.ts -t TC-39`

### TC-40: Missing referenced files on export

- Covers: AC-33
- Precondition: DB referencing 2 media files missing on disk; a read hook deletes a third media file just before it is read
- Steps: Export; list entries; read manifest
- Expected: Export succeeds; the 3 files are absent; file_count equals file entries other than manifest.json; message '3 files were missing and not included'
- Command: `npx vitest run tests/unit/backup/backup-errors.test.ts -t TC-40`

### TC-41: file_count mismatch rejected

- Covers: AC-33
- Precondition: A valid backup rewritten with manifest.file_count + 1
- Steps: Restore
- Expected: 'Backup file is corrupt'; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-41`

### TC-42: Exclusive operations guard

- Covers: AC-34
- Precondition: Restore paused at the confirm dialog; export paused mid-zip; SOC-5 update-install paused waiting on publishes; scheduler.pause and resume spied
- Steps: During each, call export, restore and 'Restart and install' IPC as listed in AC-34
- Expected: Results with codes RESTORE_IN_PROGRESS, EXPORT_IN_PROGRESS and UPDATE_IN_PROGRESS and messages as specified; rejected calls change no data and do not call pause or resume
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-42`

### TC-43: Quiesce failure after DB close reopens DB

- Covers: AC-35
- Precondition: Scheduler running; scenario (a) browser.closeAll throws after db.close is reached via a reordered hook, (b) failure injected right after the connection is closed in 4e; resume spied
- Steps: Restore a valid backup; then read posts through the repository and call save-post IPC
- Expected: Restore returns the error; DB reopened before the lock release; read and save-post succeed; resume called once; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-safety.test.ts -t TC-43`

### TC-44: Staging on the userData volume

- Covers: AC-36
- Precondition: os.tmpdir() mocked to a separate temp folder; fs.rename and file writes spied
- Steps: Restore a valid backup
- Expected: Extracted files only under userData/.restore-staging/<uuid>/; no restore writes under the mocked tmpdir; every step 6 rename has source and destination inside userData
- Command: `npx vitest run tests/unit/backup/restore.test.ts -t TC-44`

### TC-45: token_expired uses the platform's required token

- Covers: AC-37
- Precondition: Fake api platform registered with requiredTokenSecretName; backup with a fanpage that has 'fb.page.<external_id>' in the merged secrets, a fanpage without it, a fake-platform account without its token, and a browser profile
- Steps: Restore without secrets, then restore a backup with secrets of the same shape; read statuses
- Expected: In both runs: fanpage with token keeps its status; other fanpage and fake account token_expired; browser profile not token_expired
- Command: `npx vitest run tests/unit/backup/restore.test.ts -t TC-45`

### TC-46: safeStorage unavailable on export

- Covers: AC-38
- Precondition: exportAll() mocked to throw SecureStorageUnavailableError
- Steps: Export with tokens and a valid password; list the target folder; then export without tokens
- Expected: First export blocked with the specified message; no file and no .partial; second export succeeds
- Command: `npx vitest run tests/unit/backup/backup-errors.test.ts -t TC-46`

### TC-47: safeStorage unavailable on restore

- Covers: AC-38
- Precondition: Backup with secrets; safeStorage.isEncryptionAvailable mocked to false; password prompt spied
- Steps: Restore
- Expected: 'Secure storage is unavailable, so tokens and API keys cannot be restored.'; no password prompt; scheduler not paused; data unchanged
- Command: `npx vitest run tests/unit/backup/restore-validate.test.ts -t TC-47`

### TC-48: Included and excluded files, assisted-selectors round trip

- Covers: AC-39
- Precondition: userData with assisted-selectors.json, logs/app.log, backups/auto-x/, Partitions/persist_acct-x/, db.sqlite-wal; a second backup made without assisted-selectors.json
- Steps: Export and list entries; restore it and compare assisted-selectors.json; restore the second backup; inspect userData and both auto-backups
- Expected: Zip has assisted-selectors.json and no logs/, backups/, Partitions/, .restore-*, -wal or -shm entries; after first restore the file equals the exported one; after the second it does not exist; each auto-backup holds the file that existed before
- Command: `npx vitest run tests/unit/backup/backup.test.ts -t TC-48`
