# SOC-3: Phase 0: Secure secret storage (OS keychain via Electron safeStorage)

- Status: Implemented on 2026-12-30, not committed or merged yet
- Depends on: [SOC-2](SOC-2.md)
- Spec: v3 (draft)

## Implementation notes

These replace the matching parts of the spec below. The first three come from the last review round, which the tracker had not merged into the spec yet.

- **IPC envelopes.** `secrets:set`, `secrets:get` and `secrets:delete` never throw. They return `IpcResult` like the settings channels, with the codes `SECURE_STORAGE_UNAVAILABLE`, `SECRET_VALUE_EMPTY`, `INVALID_SECRET_KEY` and `INTERNAL_ERROR`. This changes AC-2, AC-4 and AC-8. The main-process API still throws.
- **App secrets.** Owner type `app` always uses owner id `app` (`APP_SECRET_OWNER_ID`), for example for the Telegram bot token and the Facebook App Secret. Any other id is rejected.
- **Database accessor.** `createSecretStore(getDb, cipher)` asks for the database on every call, so it keeps working after a restore reopens it.
- **safeStorage API.** Electron 45 marks the synchronous methods as deprecated in favour of async ones. The store still uses them because this contract is synchronous (log redaction and `importAll` need that). Electron documents that data written with `encryptString` can be read with `decryptStringAsync`, so a later switch does not lose stored secrets.
- **Tests.** TC-10 (reopened database), TC-11 (failing listener) and TC-12 (real safeStorage in the built app, with a mock keychain) were added.

## Description

Secret store in the main process for page tokens, API keys, proxy passwords and bot tokens. Values are encrypted with Electron safeStorage (macOS Keychain, Windows DPAPI). The ciphertext is stored in a `secrets` table with columns (owner_type, owner_id, name, ciphertext, updated_at) and a UNIQUE constraint on (owner_type, owner_id, name).

Lifecycle: on macOS safeStorage only works after app 'ready'. The store is created and its IPC handlers are registered only after app.whenReady() resolves. No module may call the store before then.

Validation (main and IPC):
- owner_type must be one of: account, provider, app.
- owner_id must be non-empty after trim.
- name must match ^[a-z0-9_.-]{1,64}$.
- value must be a string that is not empty or whitespace only. Otherwise the call fails with 'Secret value is empty'.
- If validation fails, no row is written or changed.

Masking rule: if the value has 8 or more characters, masked = '****' + its last 4 characters. If it has fewer than 8, masked = '****' and no characters are shown.

Errors:
- Encryption unavailable (safeStorage.isEncryptionAvailable() is false):
  - These throw SecureStorageUnavailableError('Secure storage unavailable') and write nothing: setSecret, getSecret, exportAll, importAll, secrets:set, secrets:get.
  - These still work, because they do not need encryption or decryption: hasSecret, deleteSecret, deleteByOwner, secrets:delete.
  - listPlaintextForRedaction returns [] and never throws, because SOC-6 calls it from the logging path.
- Decryption fails (keychain/DPAPI key changed, DB restored from backup or copied to another machine, other OS user, keychain item no longer trusted): the call throws SecretUnreadableError('Secret unreadable, please re-enter'). The app does not crash.

IPC (the only channels the renderer gets; none of them returns plaintext, and no error message includes it):
- secrets:set {ownerType, ownerId, name, value} -> { exists: true, masked }
- secrets:get {ownerType, ownerId, name} -> { exists: true, masked, unreadable: false } | { exists: true, masked: null, unreadable: true } | { exists: false, masked: null, unreadable: false }
- secrets:delete {ownerType, ownerId, name} -> { deleted: boolean }

Main-process-only API (fixed contract for later tasks; never exposed over IPC):
- setSecret(ownerType, ownerId, name, value): void. Inserts or replaces the value.
- getSecret(ownerType, ownerId, name): string | null. Throws SecretUnreadableError if decryption fails.
- hasSecret(ownerType, ownerId, name): boolean
- deleteSecret(ownerType, ownerId, name): boolean
- deleteByOwner(ownerType, ownerId): number. Returns the number of rows removed. Used by SOC-7.
- listPlaintextForRedaction(): string[]. All readable plaintext values; unreadable rows are skipped. Returns [] when encryption is unavailable. Never throws. Used by the SOC-6 log redaction.
- onChange(listener): unsubscribe fn. listener({ ownerType, ownerId, name, action: 'set' | 'delete' }) runs after each setSecret/secrets:set, deleteSecret/secrets:delete, deleteByOwner (once per removed row) and importAll (one 'set' event per upserted entry, emitted only after the transaction commits; no events if the import fails). The payload never contains the value. Used by SOC-6 to refresh its redaction list.
- exportAll(): { entries: {ownerType, ownerId, name, value}[], unreadable: {ownerType, ownerId, name}[] }. Used by SOC-35.
- importAll(entries): number. Validates every entry, re-encrypts it with the current machine key and upserts it in one transaction. Returns the number of upserted entries. If any entry is invalid, nothing is written and no onChange event fires. Used by SOC-35.

## Acceptance criteria

### AC-1

- **Given** safeStorage is available (in tests: a mock cipher using XOR plus base64, whose output never contains the input as a substring)
- **When** the secret 'sk-test-123456' is saved, then PRAGMA wal_checkpoint(TRUNCATE) is run and the DB is closed
- **Then** none of app.db, app.db-wal or app.db-shm (those that exist) contains the bytes 'sk-test-123456'; after reopening the DB, main-process getSecret returns 'sk-test-123456'

### AC-2

- **Given** the secret 'sk-test-123456' was saved through secrets:set over IPC
- **When** every IPC channel the secrets module registers (secrets:set, secrets:get, secrets:delete) is called with valid and invalid input
- **Then** secrets:set returns { exists: true, masked: '****3456' }; main getSecret returns 'sk-test-123456'; secrets:get returns { exists: true, masked: '****3456', unreadable: false }; no response and no thrown error message contains 'sk-test-123456'; after secrets:delete returns { deleted: true }, secrets:get returns { exists: false, masked: null, unreadable: false } and the table has 0 rows for that key

### AC-3

- **Given** secrets with values of length 3, 4, 7, 8 and 20
- **When** secrets:get is called for each
- **Then** the values of length 3, 4 and 7 return masked '****'; the values of length 8 and 20 return '****' plus their last 4 characters

### AC-4

- **Given** a DB with one existing secret ('provider','openai','api_key') and safeStorage.isEncryptionAvailable() returning false
- **When** setSecret, secrets:set, getSecret, secrets:get, exportAll, importAll (one valid entry), listPlaintextForRedaction, hasSecret and secrets:delete are called
- **Then** setSecret, secrets:set, getSecret, secrets:get, exportAll and importAll each throw SecureStorageUnavailableError with message 'Secure storage unavailable'; the set and import calls leave the table with only the 1 original row; listPlaintextForRedaction returns [] without throwing; hasSecret returns true; secrets:delete returns { deleted: true } and the table then has 0 rows

### AC-5

- **Given** owner ('account','a1') has 3 secrets and owner ('account','a2') has 2
- **When** deleteByOwner('account','a1') is called
- **Then** it returns 3; 'a1' has 0 rows, 'a2' still has 2; onChange fires 3 times with action 'delete'

### AC-6

- **Given** a saved secret whose ciphertext can no longer be decrypted (mock decryptString throws)
- **When** getSecret is called in main and secrets:get is called over IPC
- **Then** getSecret throws SecretUnreadableError with message 'Secret unreadable, please re-enter'; secrets:get returns { exists: true, masked: null, unreadable: true } without throwing; listPlaintextForRedaction skips the row; exportAll lists it under unreadable

### AC-7

- **Given** a secret saved under ('provider','openai','api_key') with value 'first-value-1111'
- **When** it is saved again with 'second-value-2222'
- **Then** the table has exactly 1 row for that key and getSecret returns 'second-value-2222'

### AC-8

- **Given** invalid input: value '' or '   ', owner_type 'user', owner_id '', or name 'Bad Name!'
- **When** each is sent to secrets:set and to main setSecret
- **Then** each call throws a validation error ('Secret value is empty' for empty or whitespace-only values) and the secrets table is unchanged

### AC-9

- **Given** the secrets module is registered and secrets exist for two owners
- **When** the registered IPC channels are listed and the main-only API is used
- **Then** the secrets module registers exactly secrets:set, secrets:get and secrets:delete, and the preload bridge exposes no other secrets method; listPlaintextForRedaction returns all readable values; onChange payloads contain no value; exportAll followed by importAll into an empty DB restores the same (owner_type, owner_id, name, value) set, returns the entry count, and fires onChange exactly once per entry with action 'set' and the matching (ownerType, ownerId, name), only after the rows are committed (the listener can read them with getSecret); importAll with one invalid entry writes nothing and fires no onChange event

## Test cases

### TC-1: Secret is encrypted at rest including WAL files

- Covers: AC-1
- Precondition: Temp DB in WAL mode; safeStorage mocked with XOR+base64 cipher; the test checks that the mock output for 'sk-test-123456' does not contain the input
- Steps: Save 'sk-test-123456'; run PRAGMA wal_checkpoint(TRUNCATE); close the DB; read the bytes of app.db, app.db-wal and app.db-shm if present; reopen and call getSecret
- Expected: Plaintext not found in any file; getSecret returns 'sk-test-123456'
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-1`

### TC-2: IPC set/get/delete never leak plaintext

- Covers: AC-2
- Precondition: IPC handlers registered against a temp DB and mocked safeStorage
- Steps: Call secrets:set with 'sk-test-123456'; check main getSecret; call secrets:get; call each channel with valid and invalid payloads, collect all responses and error messages; call secrets:delete; call secrets:get again
- Expected: Responses match AC-2; the serialized responses and error messages contain no 'sk-test-123456'; the missing secret returns { exists: false, masked: null, unreadable: false }
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-2`

### TC-3: Behavior per call when encryption is unavailable

- Covers: AC-4
- Precondition: Temp DB with one secret ('provider','openai','api_key') saved while the mock was available; then the safeStorage mock isEncryptionAvailable is switched to return false
- Steps: Call setSecret and secrets:set with a new key; call getSecret and secrets:get for the existing key; call exportAll; call importAll with one valid entry; count rows; call listPlaintextForRedaction; call hasSecret for the existing key; call secrets:delete for it; count rows
- Expected: setSecret, secrets:set, getSecret, secrets:get, exportAll and importAll throw SecureStorageUnavailableError 'Secure storage unavailable'; row count is still 1 after them; listPlaintextForRedaction returns [] and does not throw; hasSecret returns true; secrets:delete returns { deleted: true }; final row count is 0
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-3`

### TC-4: Delete by owner removes only that owner

- Covers: AC-5
- Precondition: 3 secrets for account a1, 2 for account a2; onChange listener attached
- Steps: Call deleteByOwner('account','a1')
- Expected: Returns 3; a1 has 0 rows, a2 has 2; listener called 3 times with action 'delete'
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-4`

### TC-5: Masking of short and long secrets

- Covers: AC-3
- Precondition: Temp DB, mocked safeStorage
- Steps: Save values of length 3, 4, 7, 8, 20; call secrets:get for each
- Expected: Lengths 3, 4, 7 -> '****'; 8 and 20 -> '****' plus their last 4 characters
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-5`

### TC-6: Unreadable secret is reported, not crashed

- Covers: AC-6
- Precondition: A saved secret; then the safeStorage mock decryptString is switched to throw
- Steps: Call getSecret; call secrets:get; call listPlaintextForRedaction; call exportAll
- Expected: getSecret throws SecretUnreadableError 'Secret unreadable, please re-enter'; secrets:get returns { exists: true, masked: null, unreadable: true }; the row is skipped by redaction and listed under unreadable by exportAll
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-6`

### TC-7: Saving twice replaces the value

- Covers: AC-7
- Precondition: Temp DB, mocked safeStorage
- Steps: Save 'first-value-1111' then 'second-value-2222' under ('provider','openai','api_key'); count rows; call getSecret
- Expected: Exactly 1 row; getSecret returns 'second-value-2222'
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-7`

### TC-8: Invalid input is rejected

- Covers: AC-8
- Precondition: Temp DB with one existing secret
- Steps: Call secrets:set and setSecret with value '', value '   ', owner_type 'user', owner_id '', name 'Bad Name!'
- Expected: Every call throws ('Secret value is empty' for empty values); table content is unchanged
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-8`

### TC-9: Main-only API contract, IPC surface and import events

- Covers: AC-9
- Precondition: Secrets module registered with a mocked ipcMain recording channel names; secrets for two owners (3 entries total)
- Steps: Read the recorded channels and the preload secrets bridge keys; call listPlaintextForRedaction; attach onChange and set a secret, check the payload; exportAll; on a fresh temp DB attach an onChange listener that calls getSecret for each event, then call importAll with the exported entries; compare the data and the events; on another fresh DB attach a listener and call importAll with one invalid entry among valid ones
- Expected: Channels are exactly secrets:set, secrets:get, secrets:delete; redaction list has all values; onChange payloads have no value field; importAll returns the entry count and restores the same set; the listener fires once per entry with action 'set' and matching keys, and getSecret inside the listener returns the imported value; the invalid import throws, writes 0 rows and fires 0 events
- Command: `npx vitest run tests/unit/secrets/secret-store.test.ts -t TC-9`
