# SOC-2: Phase 0: SQLite database with migrations and settings repository

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-1](SOC-1.md)
- Spec: v5 (locked)

## Implementation notes

These replace the matching parts of the spec below.

- **One native binary.** better-sqlite3 13 ships prebuilt Node-API binaries that load in both Node and Electron. The spec's separate Node-ABI build is not needed: there is no `scripts/prepare-native.mjs`, `postinstall`, `prepare:native` or `nativeBinding` option. This replaces AC-15 and TC-14; TC-14 now checks that the binary loads in Node and exists for macOS (arm64, x64) and Windows x64.
- **electron-builder is not installed yet.** SOC-5 (packaging) adds it.
- **Extra error code.** Unexpected failures in the settings handlers return `INTERNAL_ERROR`.
- **E2e tests** launch through `tests/e2e/helpers/launch.ts`, which always uses a temporary userData folder.

## Description

Add better-sqlite3 to the main process. The database file is userData/app.db, with WAL mode and foreign keys on.

Native module strategy (ABI): node_modules/better-sqlite3 holds the Electron-ABI build. Tests use a separate Node-ABI binary at node_modules/.cache/better-sqlite3-node/better_sqlite3.node. scripts/prepare-native.mjs creates that binary independently of the current node_modules state: it never copies the binary from node_modules/better-sqlite3/build. Instead it runs prebuild-install for runtime 'node' and target process.versions.node (same better-sqlite3 version as in package.json) inside a temp directory, and falls back to node-gyp rebuild in a temp copy of the package when no prebuilt binary exists. It then writes the result to the cache path (or to the path given with --out <dir>, used by tests). The npm postinstall script runs `node scripts/prepare-native.mjs` first and then `electron-builder install-app-deps`. `npm run prepare:native` runs the same script on demand and gives a correct Node-ABI binary even after postinstall. openDatabase(path, { nativeBinding? }) passes the option to better-sqlite3. The Vitest setup and the Playwright test-side DB reader pass the Node-ABI binary. The app uses the default Electron binary. Tests never rebuild node_modules/better-sqlite3, so the app keeps working after tests run.

Migrations: files live in src/main/db/migrations and are named NNN_name.sql. The version is the integer prefix. They are bundled into the main JS with import.meta.glob('./migrations/*.sql', { query: '?raw', import: 'default', eager: true }), so no .sql files are read from disk at runtime (this works with out/ and asar). The migrator is a pure function: migrate(db, migrations: {version, name, sql}[]). Tests feed it fixture lists, loaded from tests/fixtures/migrations/* by a test helper. Fixture migrations do not create schema_migrations.

migrate() steps, in order:
1. Validate the list: every name matches ^\d{3}_[a-z0-9_]+$ (file NNN_name.sql) and no version appears twice. On failure it throws an error naming the bad or duplicate file and touches nothing (no schema_migrations table is created). If db.inTransaction is true, it throws (PRAGMA foreign_keys cannot be changed inside a transaction).
2. Run CREATE TABLE IF NOT EXISTS schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL). The migrator owns this table; no migration file creates it.
3. Read applied versions. If any applied version is not in the list, throw SchemaTooNewError listing those versions and apply nothing.
4. Foreign keys off: outside any transaction, run PRAGMA foreign_keys=OFF. Reason: PRAGMA foreign_keys is a no-op inside a transaction, and later migrations rebuild tables (SOC-15 widens the post_targets CHECK, SOC-36 removes the CHECK on accounts). With foreign keys ON, DROP TABLE on a parent runs an implicit DELETE that cascades to child rows (ON DELETE CASCADE deletes them, ON DELETE SET NULL clears them), so user data would be lost silently.
5. Apply pending migrations in numeric order. Each one runs inside its own transaction, together with its schema_migrations insert. Before commit, the migrator runs PRAGMA foreign_key_check; if it returns any row, the transaction rolls back and the migrator throws an error whose message contains the file name and the first violating table. On a SQL error the transaction rolls back and the error message contains the file name (e.g. '003_broken.sql').
6. In a finally block (on success and on every error after step 4), run PRAGMA foreign_keys=ON, so PRAGMA foreign_keys reads 1 after migrate() returns or throws.

Migration authors rebuild a table with the standard SQLite pattern: CREATE TABLE x_new, INSERT INTO x_new SELECT ..., DROP TABLE x, ALTER TABLE x_new RENAME TO x, then recreate indexes. Migration files must not contain PRAGMA foreign_keys.

The first real migration, 001_init.sql, creates only settings(key TEXT PRIMARY KEY, value TEXT NOT NULL).

IPC channels: SOC-2 adds two channels to the SOC-1 IPC_CHANNELS allow-list (src/shared/ipc), each with its request and response type:
- 'settings:get': request { key: SettingKey }; response IpcResult<SettingValue<K>>.
- 'settings:set': request { key: K, value: SettingValue<K> }; response IpcResult<SettingValue<K>> (the stored value).
IpcResult<T> = { ok: true, value: T } | { ok: false, error: { code: IpcErrorCode, message: string } }, defined in src/shared/ipc/errors.ts. Without these entries window.api.invoke rejects with 'Unknown IPC channel' and registerIpcHandlers throws at startup.

IPC error transport: Electron drops custom Error properties across ipcMain.handle and contextBridge; only the message survives. So the settings handlers never throw. They return the IpcResult envelope. The preload helper unwraps it: on ok it resolves with value; otherwise it rejects with a new Error whose message is exactly `[${code}] ${message}`. A shared helper getIpcErrorCode(err) in src/shared/ipc/errors.ts parses the code from the /^\[([A-Z_]+)\] / prefix. Codes used here: UNKNOWN_SETTING, INVALID_SETTING_VALUE.

Startup order: (1) resolve userData: if the e2e launch helper passes an override (the --user-data-dir=<path> argument or the CTT_USER_DATA_DIR env var), call app.setPath('userData', path) now, before anything else; (2) app.requestSingleInstanceLock(), which is keyed to the userData path at the time of the call; if the lock is not obtained, quit with exit code 0 without opening app.db; (3) open the DB; (4) migrate; (5) register IPC handlers and open the main window. Any DB open or migration error shows a startup error window (a BrowserWindow, so tests can screenshot it) instead of the main window. app.db is never recreated, overwritten or deleted on error.

Settings: one typed schema in src/shared/settings/schema.ts. Each key has a validator and a default. A default can be a plain value or a function of context ({ osLocale }), because SOC-4 derives the language default from the OS locale. Keys use dotted names grouped by area. SOC-2 declares `ui.language` ('en' | 'vi'; default from osLocale: 'vi' when it starts with 'vi' (case-insensitive), otherwise 'en'). SOC-4 reads and writes this same key and adds `ui.lastSection`; later tasks add more keys. The settings repository runs in the main process. The renderer reaches it only through IPC as window.api.settings.get(key) and window.api.settings.set(key, value). Secrets never go into settings; they belong to SOC-3.

OS locale source (single source of truth): src/main/locale/os-locale.ts exports getOsLocale(deps?) where deps defaults to { app, argv: process.argv } and can be replaced in unit tests. Resolution order: (a) when app.isPackaged is false and argv contains --force-system-locale=<value> with a non-empty value, return that value; (b) else app.getPreferredSystemLanguages()[0] when it is a non-empty string; (c) else app.getLocale() when non-empty; (d) else 'en'. app.getLocale() alone is not used, because it is the Chromium UI locale and can be 'en' on a Vietnamese macOS. getOsLocale() is called only after app 'ready'. The settings repository is created with a context provider () => ({ osLocale: getOsLocale() }), and the settings:get / settings:set handlers use that provider for every call; no other code builds the osLocale context. SOC-4's resolveLanguage must import and call this same getOsLocale() (it does not read app.getLocale() or getPreferredSystemLanguages() itself), so settings.get('ui.language') and the language the UI was rendered in always agree.

Test names start with their id and a colon (e.g. 'TC-1: ...'), and commands filter with 'TC-N:' so TC-1 does not also run TC-10 to TC-19.

This task also owns the single-instance lock (app.requestSingleInstanceLock).

## Workflow

Startup has several branches (userData override, second instance, fresh DB, upgrade, schema too new, corrupt file, failed migration or foreign key violation with rollback) that lead to different windows, and the migrator toggles foreign keys around the transaction loop.

```mermaid
flowchart TD
  A[App start] --> U[Resolve userData: apply --user-data-dir / CTT_USER_DATA_DIR via app.setPath]
  U --> B{requestSingleInstanceLock?}
  B -- no --> B2[First instance gets second-instance and focuses its window; this process quits with code 0 without opening app.db]
  B -- yes --> C[Open userData/app.db]
  C -- not a SQLite file / open error --> E[Startup error window: Open data folder / Quit]
  C -- ok --> D[Set WAL + foreign_keys ON]
  D --> V{Migration list valid? names + unique versions}
  V -- no --> E
  V -- yes --> S[CREATE TABLE IF NOT EXISTS schema_migrations]
  S --> F[Read applied versions]
  F -- has versions not in bundle --> E
  F -- ok --> O[PRAGMA foreign_keys=OFF outside a transaction]
  O --> G{Pending migrations?}
  G -- none --> N[finally: PRAGMA foreign_keys=ON]
  N --> L[Create settings repo with context provider osLocale = getOsLocale]
  L --> M[Register IPC handlers incl. settings:get / settings:set; main window]
  G -- yes --> H[BEGIN; run next migration in numeric order]
  H -- SQL error --> R[Rollback this migration]
  H -- ok --> K{PRAGMA foreign_key_check empty?}
  K -- no --> R
  K -- yes --> I[Insert schema_migrations row, commit] --> G
  R --> N2[finally: PRAGMA foreign_keys=ON] --> E
```

## Acceptance criteria

### AC-1

- **Given** userData contains no app.db
- **When** the built app starts
- **Then** userData/app.db is created, the migrator creates schema_migrations, every bundled migration is applied, schema_migrations has exactly one row per bundled file (matching version and name), the settings table (created by 001_init.sql) exists, and the main window is shown

### AC-2

- **Given** a fixture migration list with files 001_a.sql, 002_b.sql and 010_c.sql (none of them creates schema_migrations), supplied in a shuffled order
- **When** the migrator runs on an empty DB
- **Then** the migrator creates schema_migrations itself, the migrations are applied in numeric order 1, 2, 10, and schema_migrations holds exactly the rows (1,'001_a'), (2,'002_b'), (10,'010_c') in that order

### AC-3

- **Given** a DB where all migrations are already applied, including a fixture migration that INSERTs one row into table t
- **When** the migrator runs again (or the app restarts)
- **Then** no migration runs again, table t still has exactly 1 row, and the schema_migrations row count is unchanged

### AC-4

- **Given** migration 3 contains a valid CREATE TABLE c3 followed by an invalid SQL statement
- **When** the migrator runs
- **Then** it throws an error whose message contains '003_broken.sql'; table c3 does not exist; tables from migrations 1 and 2 exist; schema_migrations has exactly 2 rows; PRAGMA foreign_keys returns 1 afterwards

### AC-5

- **Given** a DB already migrated to version 2 that holds user data in a table created by migration 1
- **When** the migrator runs with a list that adds migration 3
- **Then** only migration 3 is applied (schema_migrations gains exactly one row, version 3) and the earlier user data is unchanged

### AC-6

- **Given** schema_migrations contains a version that is not in the bundled list (app downgrade or a backup from a newer version)
- **When** the migrator runs
- **Then** it throws SchemaTooNewError listing the unknown versions, applies nothing, and leaves the DB unchanged

### AC-7

- **Given** app.db exists but is not a valid SQLite database (for example random bytes)
- **When** the DB is opened
- **Then** DbOpenError is thrown, and the file stays byte-for-byte identical (never recreated or overwritten)

### AC-8

- **Given** opening or migrating the DB at startup fails (AC-4, AC-6, AC-7 or AC-18)
- **When** the app starts
- **Then** no main window is created; a startup error window shows the reason (failed migration file name, unknown versions, or 'database file is damaged'), the app.db path, and two buttons: 'Open data folder' (opens userData in the OS file manager) and 'Quit'; app.db is not modified

### AC-9

- **Given** a DB opened with openDatabase
- **When** PRAGMA journal_mode and PRAGMA foreign_keys are read
- **Then** they return 'wal' and 1

### AC-10

- **Given** the settings repository on a migrated DB
- **When** set('ui.language','vi') is called, the DB is closed and reopened, and get('ui.language') is called; separately, get is called for a declared key that was never set
- **Then** the first get returns 'vi'; the never-set key returns its declared default, and a function default is called with the provided context (osLocale 'vi-VN' gives 'vi', osLocale 'en-US' gives 'en')

### AC-11

- **Given** the settings row for a declared key holds invalid JSON or a value that fails the key's validator
- **When** get is called for that key
- **Then** the declared default is returned, exactly one warning is logged that includes the key name, and the stored row is not changed

### AC-12

- **Given** TypeScript code that calls settings get or set with an undeclared key (including the old name 'language'), or with a value of the wrong type
- **When** npm run typecheck runs
- **Then** those calls are compile errors (checked with @ts-expect-error lines in a test file), and typecheck exits 0

### AC-13

- **Given** the settings IPC handlers and the preload helper behind window.api.settings.get and window.api.settings.set
- **When** they are called with an undeclared key, or with a declared key and an invalid value
- **Then** the handler does not throw and returns {ok:false,error:{code:'UNKNOWN_SETTING',message}} for an undeclared key and {ok:false,error:{code:'INVALID_SETTING_VALUE',message}} for an invalid value (stored value unchanged); a valid call returns {ok:true,value}; the preload helper rejects with an Error whose message starts with '[UNKNOWN_SETTING] ' or '[INVALID_SETTING_VALUE] ', and getIpcErrorCode returns that code; no declared key matches /token|secret|password|api.?key|credential/i

### AC-14

- **Given** the migrations bundled with import.meta.glob
- **When** the bundled list is compared with src/main/db/migrations and applied to an empty DB
- **Then** it contains exactly the .sql files in that folder, every file name matches NNN_name.sql, no bundled file contains 'schema_migrations' or 'PRAGMA foreign_keys', and after applying it the schema_migrations (created by the migrator) and settings tables exist; files with a bad name or a duplicate version make the migrator throw before it creates schema_migrations or applies anything

### AC-15

- **Given** npm install has run (postinstall: prepare-native first, then electron-builder install-app-deps)
- **When** the unit tests load better-sqlite3, or npm run prepare:native (scripts/prepare-native.mjs) is run after postinstall
- **Then** the Node-ABI binary at node_modules/.cache/better-sqlite3-node/better_sqlite3.node loads in Node; running prepare-native after postinstall (with --out to a temp dir) produces a binary that also loads in Node and is not byte-identical to node_modules/better-sqlite3/build/Release/better_sqlite3.node; the node_modules/better-sqlite3 default binary fails to load in plain Node with a NODE_MODULE_VERSION error, which proves it is still the Electron build; if the Node-ABI binary is missing, the Vitest global setup fails with the message 'Run npm run prepare:native'

### AC-16

- **Given** the app is running with a userData folder set through the e2e override (--user-data-dir or CTT_USER_DATA_DIR), applied before requestSingleInstanceLock
- **When** a second instance is launched with the same userData override
- **Then** the second process exits with code 0 within 5 seconds without opening app.db; the first instance receives 'second-instance', restores and focuses its window, and still has exactly one main window

### AC-17

- **Given** a DB opened with openDatabase (foreign_keys ON) where migration 1 created parent table p and child table c (c.p_id REFERENCES p(id) ON DELETE CASCADE) and c holds 3 rows, and a second child table n (ON DELETE SET NULL) holds 2 rows with non-null p_id
- **When** the migrator applies a later migration that rebuilds p (CREATE TABLE p_new, INSERT ... SELECT, DROP TABLE p, ALTER TABLE p_new RENAME TO p)
- **Then** c still has the same 3 rows, n still has the same 2 rows with unchanged non-null p_id, schema_migrations gains exactly one row, and PRAGMA foreign_keys returns 1 after migrate() returns; calling migrate() while db.inTransaction is true throws before anything is applied

### AC-18

- **Given** a pending migration that leaves a foreign key violation (for example it inserts a child row whose parent does not exist)
- **When** the migrator applies it
- **Then** PRAGMA foreign_key_check finds the violation before commit; the migration's transaction rolls back (its changes and its schema_migrations row are absent); the thrown error message contains the file name and the violating table name; PRAGMA foreign_keys returns 1 afterwards

### AC-19

- **Given** the SOC-1 IPC_CHANNELS allow-list and registerIpcHandlers
- **When** the settings handlers are registered and the renderer calls window.api.settings.get / set
- **Then** IPC_CHANNELS contains 'settings:get' and 'settings:set' with their request and IpcResult response types; registerIpcHandlers does not throw; the bridge forwards both channels instead of rejecting with 'Unknown IPC channel'

### AC-20

- **Given** getOsLocale(deps) in src/main/locale/os-locale.ts with fake app and argv
- **When** it is called with: (1) isPackaged false and argv containing --force-system-locale=vi-VN while getPreferredSystemLanguages returns ['en-US'] and getLocale returns 'en'; (2) isPackaged true with the same argv; (3) no flag, getPreferredSystemLanguages returns ['vi-VN','en-US'] and getLocale returns 'en'; (4) getPreferredSystemLanguages returns [] and getLocale returns 'vi'; (5) both empty
- **Then** it returns (1) 'vi-VN', (2) 'en-US' (flag ignored when packaged), (3) 'vi-VN' (not 'en' from getLocale), (4) 'vi', (5) 'en'

### AC-21

- **Given** the settings IPC handlers built by the main-process factory, with getOsLocale replaced by a spy returning 'vi-VN', on a migrated DB where ui.language was never set
- **When** 'settings:get' is invoked with key 'ui.language'
- **Then** the spy is called, the repository receives context { osLocale: 'vi-VN' }, the handler returns {ok:true,value:'vi'}; with the spy returning 'en-US' it returns {ok:true,value:'en'}; the main-process source contains no call to app.getLocale() or app.getPreferredSystemLanguages() outside src/main/locale/os-locale.ts

### AC-22

- **Given** the built app started with empty temp userData and --force-system-locale=vi-VN (not packaged)
- **When** the renderer calls window.api.settings.get('ui.language') before any set
- **Then** it returns 'vi'

## Test cases

### TC-1: Fixture migrations apply in numeric order with exact records

- Covers: AC-2
- Precondition: Empty temp DB; fixture list 001_a, 002_b, 010_c (none creates schema_migrations) supplied as [010_c, 001_a, 002_b]
- Steps: Run migrate(db, fixtures); read schema_migrations ORDER BY rowid; read the order log table that each fixture appends to
- Expected: schema_migrations exists; rows are exactly (1,'001_a'), (2,'002_b'), (10,'010_c'); the order log is 1, 2, 10
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-1:`

### TC-2: Second run does not re-apply a non-idempotent migration

- Covers: AC-3
- Precondition: Temp DB migrated with fixtures where 002 runs INSERT INTO t VALUES (1)
- Steps: Run migrate a second time with the same list
- Expected: No error; SELECT COUNT(*) FROM t = 1; schema_migrations row count unchanged
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-2:`

### TC-3: Broken migration rolls back only itself

- Covers: AC-4
- Precondition: Fixtures 001_a (CREATE TABLE a), 002_b (CREATE TABLE b), 003_broken (CREATE TABLE c3 (...); followed by an invalid statement)
- Steps: Run migrate on an empty temp DB opened with openDatabase and catch the error; read PRAGMA foreign_keys
- Expected: Error message contains '003_broken.sql'; tables a and b exist; c3 does not exist; schema_migrations has exactly 2 rows; PRAGMA foreign_keys = 1
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-3:`

### TC-4: Settings persist across reopen; defaults for never-set keys

- Covers: AC-10
- Precondition: Temp DB migrated with the real bundled migrations
- Steps: set('ui.language','vi'); close; reopen; get('ui.language'). On a fresh DB, get('ui.language') with context osLocale 'vi-VN' and then with 'en-US'
- Expected: 'vi' after reopen; the fresh DB returns 'vi' for vi-VN and 'en' for en-US
- Command: `npx vitest run tests/unit/db/settings-repo.test.ts -t TC-4:`

### TC-5: WAL and foreign keys enabled

- Covers: AC-9
- Precondition: Temp DB opened with openDatabase
- Steps: Read PRAGMA journal_mode and PRAGMA foreign_keys
- Expected: 'wal' and 1
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-5:`

### TC-6: Upgrade applies only the new migration and keeps data

- Covers: AC-5
- Precondition: Temp DB migrated with fixtures 001 and 002; a row inserted into the table from 001
- Steps: Run migrate with fixtures 001, 002, 003
- Expected: schema_migrations gains exactly one row (version 3); the inserted row is unchanged; the table from 003 exists
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-6:`

### TC-7: Unknown applied version is refused

- Covers: AC-6
- Precondition: Temp DB migrated with 001, 002, 003; the migrator is then given only 001 and 002
- Steps: Run migrate and catch the error; compare the DB schema (sqlite_master) and all rows before and after
- Expected: SchemaTooNewError whose message lists version 3; schema and rows unchanged
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-7:`

### TC-8: Corrupt file is not recreated

- Covers: AC-7
- Precondition: Temp app.db containing 4 KB of random bytes; its SHA-256 recorded
- Steps: Call openDatabase on it and catch the error; hash the file again
- Expected: DbOpenError thrown; SHA-256 unchanged; no new app.db-wal file left that changes the original
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-8:`

### TC-9: Bad file names and duplicate versions are rejected before anything is created

- Covers: AC-14
- Precondition: Two fixture lists: one with 'abc.sql', one with both 002_x and 002_y; two empty temp DBs
- Steps: Run migrate on each empty temp DB with each list; query sqlite_master for schema_migrations
- Expected: Both throw an error naming the bad or duplicate file; schema_migrations does not exist in either DB; sqlite_master is empty in both
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-9:`

### TC-10: Invalid stored value falls back to the default with a warning

- Covers: AC-11
- Precondition: Migrated temp DB; logger spy injected; settings row for ui.language set to '{bad json' and then to '"fr"'
- Steps: Call get('ui.language') for each case; read the raw row afterwards
- Expected: Returns the default each time; the spy has exactly one warning per call and it contains 'ui.language'; the raw row is unchanged
- Command: `npx vitest run tests/unit/db/settings-repo.test.ts -t TC-10:`

### TC-11: Undeclared keys and wrong value types fail to compile

- Covers: AC-12
- Precondition: tests/unit/db/settings-types.test-d.ts contains @ts-expect-error lines for get('nope'), get('language'), set('nope', 1) and set('ui.language', 42), plus a valid set('ui.language','vi') without the directive
- Steps: Run typecheck
- Expected: Exit code 0 (an unused @ts-expect-error would fail it)
- Command: `npm run typecheck`

### TC-12: Settings IPC returns error envelopes; preload rethrows with code prefix; schema has no secrets

- Covers: AC-13
- Precondition: Settings IPC handlers registered against a migrated temp DB with a fake ipcMain; preload unwrap helper wired to the fake ipcRenderer.invoke
- Steps: Invoke handler 'settings:get' with key 'accessToken'; invoke 'settings:set' with ('ui.language','xx'); invoke 'settings:get' with 'ui.language'; call the preload helper get('accessToken') and catch; call getIpcErrorCode on the caught error; scan all schema keys with the secret regex
- Expected: Handlers do not throw; get('accessToken') returns {ok:false,error:{code:'UNKNOWN_SETTING',message:<string>}}; set('ui.language','xx') returns {ok:false,error:{code:'INVALID_SETTING_VALUE',message:<string>}}; get('ui.language') returns {ok:true,value:<previous value>}; the preload helper rejects with an Error whose message matches /^\[UNKNOWN_SETTING\] /; getIpcErrorCode returns 'UNKNOWN_SETTING'; no key matches the regex
- Command: `npx vitest run tests/unit/db/settings-ipc.test.ts -t TC-12:`

### TC-13: Bundled migration list matches the source folder

- Covers: AC-14
- Precondition: Real src/main/db/migrations folder
- Steps: Compare the import.meta.glob list with fs.readdirSync of the folder; check file contents for 'schema_migrations' and 'PRAGMA foreign_keys' (case-insensitive); apply the list to an empty temp DB
- Expected: The same set of names, all matching ^\d{3}_[a-z0-9_]+\.sql$; no file mentions schema_migrations or PRAGMA foreign_keys; schema_migrations and settings tables exist after applying
- Command: `npx vitest run tests/unit/db/bundled-migrations.test.ts -t TC-13:`

### TC-14: Node-ABI test binary and Electron app binary coexist, also after on-demand prepare:native

- Covers: AC-15
- Precondition: npm install done (postinstall finished, so node_modules/better-sqlite3 is the Electron build)
- Steps: Load better-sqlite3 with nativeBinding set to the cache path and run SELECT 1; in a child Node process run scripts/prepare-native.mjs --out <temp dir>, then load better-sqlite3 with nativeBinding set to the new file and run SELECT 1; compare its hash with node_modules/better-sqlite3/build/Release/better_sqlite3.node; in a child Node process, load the default binding; call the global-setup check with a missing path
- Expected: Both SELECT 1 calls return 1; the freshly prepared binary differs from the node_modules binary; the child process loading the default binding fails with NODE_MODULE_VERSION in stderr; the setup check throws 'Run npm run prepare:native'
- Command: `npx vitest run tests/unit/db/native-binding.test.ts -t TC-14:`

### TC-15: Built app creates app.db and applies all migrations on first start

- Covers: AC-1, AC-14
- Precondition: App built to out/ by electron-vite; empty temp userData passed through the SOC-1 e2e launch helper (--user-data-dir)
- Steps: Launch; wait for the main window; take a screenshot; close the app; open temp userData/app.db from the test using the Node-ABI binding
- Expected: Main window visible; app.db exists in the temp userData; schema_migrations rows equal the bundled file list; settings table exists; screenshot saved to CTT_EVIDENCE_DIR (or a temp folder)
- Command: `npx playwright test tests/e2e/db-startup.spec.ts -g TC-15:`

### TC-16: Restart applies nothing; settings set over IPC persist; error code reaches the renderer

- Covers: AC-3, AC-13, AC-19
- Precondition: Temp userData after one successful launch
- Steps: In the renderer, call window.api.settings.set('ui.language','vi'); close; record the schema_migrations count; relaunch; call window.api.settings.get('ui.language'); call window.api.settings.get('accessToken') in a try/catch and return err.message; take a screenshot
- Expected: get returns 'vi'; the accessToken call rejects and err.message matches /^\[UNKNOWN_SETTING\] / (not 'Unknown IPC channel'); schema_migrations count unchanged after the restart; screenshot saved
- Command: `npx playwright test tests/e2e/db-startup.spec.ts -g TC-16:`

### TC-17: Corrupt app.db shows the startup error window

- Covers: AC-7, AC-8
- Precondition: Temp userData with app.db filled with random bytes; SHA-256 recorded
- Steps: Launch; wait for the startup error window; take a screenshot; check the window list; click 'Quit'
- Expected: Exactly one window, the startup error window, showing 'database file is damaged', the app.db path, and the 'Open data folder' and 'Quit' buttons; no main window; app exits after Quit; SHA-256 unchanged; screenshot saved
- Command: `npx playwright test tests/e2e/db-startup.spec.ts -g TC-17:`

### TC-18: DB from a newer app version shows the startup error window

- Covers: AC-6, AC-8
- Precondition: Temp userData with a migrated app.db plus an extra schema_migrations row with version 999
- Steps: Launch; wait for the startup error window; take a screenshot
- Expected: Error window lists version 999; no main window; schema_migrations still has the 999 row and no other changes; screenshot saved
- Command: `npx playwright test tests/e2e/db-startup.spec.ts -g TC-18:`

### TC-19: Second instance with the same userData override focuses the first and exits

- Covers: AC-16
- Precondition: First instance running with temp userData passed as --user-data-dir; its main window minimized
- Steps: Spawn a second instance with the same --user-data-dir; wait up to 5 seconds; inspect the first instance's windows; take a screenshot
- Expected: The second process exits with code 0 within 5 seconds; the first instance has exactly one main window, which is no longer minimized and is focused; screenshot saved
- Command: `npx playwright test tests/e2e/db-startup.spec.ts -g TC-19:`

### TC-20: Rebuilding a parent table keeps CASCADE and SET NULL child rows; foreign_keys restored

- Covers: AC-17
- Precondition: Temp DB opened with openDatabase (foreign_keys = 1); fixture 001_parent creates p(id INTEGER PRIMARY KEY, name TEXT CHECK(length(name) < 10)), c(id, p_id REFERENCES p(id) ON DELETE CASCADE) and n(id, p_id REFERENCES p(id) ON DELETE SET NULL); migrated; 2 rows in p, 3 rows in c, 2 rows in n inserted; all rows snapshotted
- Steps: Run migrate with 001_parent plus 002_rebuild_parent (CREATE TABLE p_new without the CHECK, INSERT INTO p_new SELECT * FROM p, DROP TABLE p, ALTER TABLE p_new RENAME TO p); read c, n, schema_migrations and PRAGMA foreign_keys; separately, call migrate inside db.transaction and catch
- Expected: c has the same 3 rows; n has the same 2 rows with unchanged non-null p_id; p has no CHECK in sqlite_master and the same 2 rows; schema_migrations gained exactly one row (version 2); PRAGMA foreign_keys = 1; the call inside a transaction throws and applies nothing
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-20:`

### TC-21: Migration that leaves a foreign key violation is rolled back

- Covers: AC-18, AC-4
- Precondition: Temp DB opened with openDatabase and migrated with 001_parent (from TC-20); fixture 002_orphan creates table extra and inserts a row into c with p_id 999 (no such parent)
- Steps: Run migrate with 001_parent and 002_orphan and catch the error; read sqlite_master, c, schema_migrations and PRAGMA foreign_keys
- Expected: Error message contains '002_orphan.sql' and 'c'; table extra does not exist; c has no row with p_id 999; schema_migrations has only version 1; PRAGMA foreign_keys = 1
- Command: `npx vitest run tests/unit/db/migrations.test.ts -t TC-21:`

### TC-22: Settings channels are in the IPC allow-list and register without error

- Covers: AC-19
- Precondition: SOC-1 IPC_CHANNELS, registerIpcHandlers and the preload bridge with a fake ipcMain / ipcRenderer
- Steps: Check IPC_CHANNELS for 'settings:get' and 'settings:set'; call registerIpcHandlers with the settings handlers; call the bridge invoke for 'settings:get' with key 'ui.language'
- Expected: Both channels are present; registerIpcHandlers does not throw; the bridge call resolves with the value instead of rejecting with 'Unknown IPC channel'
- Command: `npx vitest run tests/unit/db/settings-ipc.test.ts -t TC-22:`

### TC-23: getOsLocale resolution order

- Covers: AC-20
- Precondition: getOsLocale imported from src/main/locale/os-locale.ts; fake app objects (isPackaged, getPreferredSystemLanguages, getLocale) and fake argv
- Steps: Call getOsLocale with each of the 5 fake setups from AC-20
- Expected: Returns 'vi-VN', 'en-US', 'vi-VN', 'vi', 'en' in that order
- Command: `npx vitest run tests/unit/settings/os-locale.test.ts -t TC-23:`

### TC-24: Settings IPC handler passes getOsLocale() as the settings context

- Covers: AC-21
- Precondition: Migrated temp DB with ui.language never set; settings handlers built by the main-process factory with getOsLocale replaced by a spy; fake ipcMain
- Steps: Spy returns 'vi-VN'; invoke 'settings:get' with 'ui.language'; switch the spy to 'en-US' and invoke again; check the context the repository received; grep src/main for app.getLocale( and getPreferredSystemLanguages( outside src/main/locale/os-locale.ts
- Expected: Spy called on each invoke; repository context is { osLocale: 'vi-VN' } then { osLocale: 'en-US' }; results are {ok:true,value:'vi'} then {ok:true,value:'en'}; the grep finds no other call sites
- Command: `npx vitest run tests/unit/db/settings-ipc.test.ts -t TC-24:`

### TC-25: Built app with forced Vietnamese system locale returns 'vi' as the language default

- Covers: AC-22
- Precondition: App built to out/; empty temp userData; launched through the e2e helper with --user-data-dir and --force-system-locale=vi-VN
- Steps: Wait for the main window; in the renderer call window.api.settings.get('ui.language'); take a screenshot
- Expected: The call returns 'vi'; screenshot saved to CTT_EVIDENCE_DIR (or a temp folder)
- Command: `npx playwright test tests/e2e/db-startup.spec.ts -g TC-25:`
