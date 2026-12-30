# SOC-6: Phase 0: Logging and log viewer

- Status: Implemented on 2026-12-30, not committed or merged yet
- Depends on: [SOC-4](SOC-4.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Fixed format.** Entries are `[time] [level] text`. Entries of the page start with `[renderer]`.
- **Redaction before formatting.** Objects and errors are turned into text by the app, not by electron-log, so nested values, circular objects and properties of errors are covered too.
- **Known secrets.** The list is read at the start and after each change of the secret store. Without stored secrets the keychain is not touched.
- **Electron warnings.** Each start with stored secrets logs three warnings that `safeStorage`'s synchronous functions are deprecated (see SOC-3).

## Description

Logging with electron-log in the main and renderer processes, secret redaction, and a log viewer in Settings > Logs.

File and levels
- resolvePathFn is set to <userData>/logs/app.log, so logs do not go to the electron-log default (~/Library/Logs/<app> on macOS).
- Minimum level written to the file: 'info' in packaged (production) builds, 'debug' in dev (app.isPackaged === false).
- Line format: '[YYYY-MM-DD HH:mm:ss.SSS] [level] message'. Any line that does not start with this header belongs to the entry above it, for example stack trace lines.

Rotation
- maxSize is 5 MB (injectable for tests). A custom archiveLogFn is required, because by default electron-log keeps only one app.old.log.
- On rotation: app.4.log -> app.5.log, ..., app.1.log -> app.2.log, then app.log -> app.1.log, and a new empty app.log is created. The old app.5.log is deleted first. The result is app.log plus at most 5 archives (app.1.log is the newest archive, app.5.log the oldest).
- The entry that triggers rotation is written to the new app.log. No entry is lost or duplicated.

Redaction
- One redact() function runs on every entry before it is written, as an electron-log hook. It applies to string messages, objects and arrays (walked recursively, including nested string values and JSON-serialized forms), Error message and stack, and entries forwarded from the renderer.
- Built-in patterns. Each one matches only at a token boundary with a minimum length, and only the secret part is replaced with '***':
  - Facebook tokens: \bEAA[A-Za-z0-9]{6,}
  - OpenAI-style keys: \bsk-[A-Za-z0-9_-]{6,} (also covers sk-ant-, sk-proj-, sk-or-)
  - Google keys: \bAIza[0-9A-Za-z_-]{10,}
  - Replicate: \br8_[A-Za-z0-9]{6,}
  - Groq: \bgsk_[A-Za-z0-9]{6,}
  - Telegram bot tokens: \b\d{6,}:[A-Za-z0-9_-]{20,}, including api.telegram.org/bot<token>/ URLs
  - Headers: 'Authorization: Bearer <x>', 'Authorization: Basic <x>', 'x-api-key: <x>', 'x-goog-api-key: <x>' (case-insensitive, both header text and object keys)
  - Query or form parameters: access_token, client_secret, fb_exchange_token, api_key, key, token, password=<value>
  - URL credentials: scheme://user:pass@host -> scheme://user:***@host
  - Object keys named token, accessToken, access_token, apiKey, api_key, secret, clientSecret, password, authorization: the value is replaced with '***'
- Secret store values: the secret store (SOC-3) tells the logger about every value it saves, loads or deletes. The logger keeps the values in memory and replaces each exact occurrence that is 6 or more characters long with '***'. The values are never written anywhere.
- No over-redaction: normal words such as 'task-123', 'desk-top', 'risk-free' or 'task-list updated' are logged unchanged.

Renderer
- The preload exposes window.api.log.{debug,info,warn,error} (SOC-1 bridge) over IPC. It works with sandbox: true and contextIsolation: true. The renderer never imports electron-log/main.
- The renderer registers window 'error' and 'unhandledrejection' handlers. Each one forwards an error entry with message and stack through window.api.log.error. The main process redacts the entry and writes it with the prefix '[renderer]'.

Log viewer (Settings > Logs)
- Level select: All (default), error, warn, info, debug. Picking a level shows exactly that level, not that level and above.
- The 'last 500' limit counts entries after the filter: the viewer shows the 500 newest entries that match, newest first.
- If app.log holds fewer than 500 matching entries, the reader continues with app.1.log, then app.2.log ... app.5.log, until it has 500 or the archives run out.
- A multi-line entry (for example a stack trace) shows as one row, with the full text in the row and expandable.
- Lines before the first valid header in a file are skipped. A note shows 'N malformed lines skipped' when N > 0.
- Empty state: when no log file exists or no entry matches, the viewer shows 'No log entries'.
- If a file cannot be read, an error banner shows 'Could not read log file: <reason>'. The view stays usable, and any entries already read from other files are still shown.
- A 'Refresh' button reloads the list.
- The 'Open log folder' button calls shell.openPath(<userData>/logs) through IPC. If openPath returns a non-empty error string, a toast shows 'Could not open log folder: <error>'.

## Acceptance criteria

### AC-1

- **Given** the app starts
- **When** the logger is initialized
- **Then** the log file path is <userData>/logs/app.log; the file level is 'info' when app.isPackaged is true and 'debug' when false (a debug entry is written in dev and not written in production)

### AC-2

- **Given** app.log has reached the size limit and app.1.log..app.5.log already exist
- **When** another entry is written
- **Then** the old app.5.log is deleted, archives shift by one, the previous app.log becomes app.1.log, the new entry is the first line of a new app.log, and at most app.log plus 5 archives exist; across all files every written entry appears exactly once

### AC-3

- **Given** messages containing 'EAABwz123456', 'sk-abc123456', 'Authorization: Bearer xyz789', 'x-api-key: k123456', 'x-goog-api-key: g123456', 'AIzaSyA1234567890', 'r8_abc12345', 'gsk_abc12345', '123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw', 'https://api.telegram.org/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/sendMessage', 'https://graph.facebook.com/v19.0/me?access_token=EAAtok123&client_secret=cs123456' and 'http://user:p4ssw0rd@proxy.local:8080'
- **When** each is logged
- **Then** the written line contains '***' in place of each secret value and none of the secret values; non-secret parts (host, path, user name, parameter names) remain

### AC-4

- **Given** a value 'my-custom-secret-42' was saved through the secret store (SOC-3)
- **When** a message containing that value is logged, in main or forwarded from the renderer
- **Then** the written line contains '***' and not 'my-custom-secret-42'; after the secret is deleted from the store, later lines are no longer redacted for it

### AC-5

- **Given** an object {accessToken:'abc123456', nested:{url:'...?access_token=EAAx123456'}} and an Error whose message and stack contain 'sk-abc123456'
- **When** they are logged
- **Then** the written output contains none of the secret values, and '***' appears where each one was

### AC-6

- **Given** messages 'task-list updated', 'task-123 done', 'desk-top layout', 'risk-free', 'skip-intro', 'keyboard key pressed'
- **When** they are logged
- **Then** each line is written unchanged with no '***'

### AC-7

- **Given** more than 500 log entries of levels error, warn, info and debug
- **When** the user opens Settings > Logs and selects a level from All, error, warn, info, debug
- **Then** only entries of exactly that level are listed (all levels for All), ordered by timestamp newest first, with at most 500 rows, being the 500 newest matching entries

### AC-8

- **Given** an entry with a multi-line stack trace, an app.log that has fewer than 500 matching entries plus archives, and a file starting with lines that have no valid header
- **When** the viewer loads entries
- **Then** the multi-line entry is one row containing all of its lines; entries from app.1.log..app.5.log fill up to 500 in newest-first order; the headerless lines are skipped and 'N malformed lines skipped' shows the correct N

### AC-9

- **Given** no log file exists, or the filter matches nothing, or app.log cannot be read
- **When** the user opens Settings > Logs
- **Then** the view shows 'No log entries' for the first two cases; for an unreadable file it shows the banner 'Could not read log file: <reason>' and the app does not crash

### AC-10

- **Given** Settings > Logs is open
- **When** the user clicks 'Open log folder'
- **Then** shell.openPath is called once with <userData>/logs; if it returns an error string, a toast 'Could not open log folder: <error>' is shown

### AC-11

- **Given** the app runs with sandbox and contextIsolation enabled
- **When** the renderer throws an uncaught synchronous error whose message contains 'sk-abc123456'
- **Then** within 2 seconds app.log contains an error entry with prefix '[renderer]', the error message with the key shown as '***', and at least one stack line

### AC-12

- **Given** the app runs with sandbox and contextIsolation enabled
- **When** a promise in the renderer rejects with an Error and no handler
- **Then** within 2 seconds app.log contains an error entry with prefix '[renderer]', the rejection message and its stack

## Test cases

### TC-1: Log rotation keeps app.log plus 5 archives without losing entries

- Covers: AC-2
- Precondition: Logger set up with a temp log dir and an injected size limit of 1 KB
- Steps: Write numbered entries until 7 rotations have happened. After each rotation, record the first entry of app.log and the last entry of app.1.log. Collect all entries from app.log and app.1..app.5.log.
- Expected: Only app.log and app.1.log..app.5.log exist. The oldest entries (from the first 2 rotations) are gone, which proves the oldest archive was deleted. app.1.log holds newer entries than app.5.log. For each rotation, the entry that triggered it is the first line of the new app.log. The surviving entries form a continuous sequence with no gaps or duplicates.
- Command: `npx vitest run tests/unit/logging/logger.test.ts -t TC-1`

### TC-2: Built-in secret patterns are redacted and normal words are not

- Covers: AC-3, AC-6
- Precondition: Logger with redaction, writing to a temp file
- Steps: Log each sample secret string from AC-3. Then log each harmless string from AC-6. Read the file.
- Expected: Each secret line contains '***' and none of the secret values. Hosts, paths, user names and parameter names are kept. Each harmless line is written byte-for-byte unchanged.
- Command: `npx vitest run tests/unit/logging/logger.test.ts -t TC-2`

### TC-3: Log viewer filter, order, 500 cap and multi-line rows

- Covers: AC-7, AC-8
- Precondition: App launched with a seeded app.log of 1200 entries: 400 error, 300 warn, 400 info, 100 debug, with increasing timestamps and some error entries that have 5-line stack traces
- Steps: Open Settings > Logs and take a screenshot. Check the number of rows and their order for All. Select 'error' and take a screenshot. Check the rows. Select 'warn' and check the rows.
- Expected: All shows 500 rows, newest first, and the top row is the last seeded entry. 'error' shows 400 rows, all error, in descending timestamp order, and each multi-line stack entry is a single row containing all 5 lines. 'warn' shows 300 rows, all warn. Screenshots are saved.
- Command: `npx playwright test tests/e2e/logs.spec.ts -g TC-3`

### TC-4: Renderer uncaught error is forwarded and redacted

- Covers: AC-11
- Precondition: App launched with sandbox and contextIsolation enabled and a temp userData
- Steps: In the renderer, run via evaluate: setTimeout(() => { throw new Error('boom sk-abc123456') }). Wait up to 2 s, then read <userData>/logs/app.log.
- Expected: An error entry with '[renderer]' and 'boom ***' is followed by at least one stack line. 'sk-abc123456' does not appear in the file.
- Command: `npx playwright test tests/e2e/logs.spec.ts -g TC-4`

### TC-5: Secret store values are redacted

- Covers: AC-4
- Precondition: Secret store (SOC-3) with an in-memory keychain mock wired to the logger, writing to a temp file
- Steps: Save 'my-custom-secret-42' through the secret store. Log 'value is my-custom-secret-42' from main. Log the same text through the renderer-forward handler. Delete the secret, then log the text again.
- Expected: The first two lines show 'value is ***' and do not contain the value. The line logged after deletion shows the value unchanged.
- Command: `npx vitest run tests/unit/logging/logger.test.ts -t TC-5`

### TC-6: Objects, nested values and Errors are redacted

- Covers: AC-5
- Precondition: Logger with redaction, writing to a temp file
- Steps: Log the object from AC-5. Log an Error whose message and stack contain 'sk-abc123456'. Log an object with headers {Authorization:'Bearer xyz789','x-api-key':'k123456'}. Read the file.
- Expected: None of 'abc123456', 'EAAx123456', 'sk-abc123456', 'xyz789' or 'k123456' appears. '***' appears in each place where they were.
- Command: `npx vitest run tests/unit/logging/logger.test.ts -t TC-6`

### TC-7: Renderer unhandled promise rejection is forwarded

- Covers: AC-12
- Precondition: App launched with sandbox and contextIsolation enabled and a temp userData
- Steps: In the renderer, run via evaluate: Promise.reject(new Error('async boom')). Wait up to 2 s, then read app.log.
- Expected: An error entry with '[renderer]' and 'async boom' is followed by at least one stack line.
- Command: `npx playwright test tests/e2e/logs.spec.ts -g TC-7`

### TC-8: Open log folder button

- Covers: AC-10
- Precondition: App launched. shell.openPath stubbed in main via electronApp.evaluate to record calls and return '' the first time and 'Access denied' the second time
- Steps: Open Settings > Logs. Click 'Open log folder' and read the recorded calls. Click again and take a screenshot of the toast.
- Expected: The first click records one call with <userData>/logs and shows no toast. The second click shows the toast 'Could not open log folder: Access denied'. The screenshot is saved.
- Command: `npx playwright test tests/e2e/logs.spec.ts -g TC-8`

### TC-9: Empty state and unreadable log file

- Covers: AC-9
- Precondition: App launched with a temp userData and the logs folder removed
- Steps: Open Settings > Logs and take a screenshot. Seed app.log with only info entries, click Refresh and select 'error', then take a screenshot. Replace app.log with a directory named app.log (unreadable as a file), click Refresh, then take a screenshot.
- Expected: The first two screenshots show 'No log entries'. The third shows the banner 'Could not read log file: ...', and the Settings page still responds to navigation.
- Command: `npx playwright test tests/e2e/logs.spec.ts -g TC-9`

### TC-10: Log reader: archives, multi-line entries, malformed lines

- Covers: AC-8
- Precondition: Temp log dir with app.log (100 error entries, starting with 3 headerless lines), app.1.log (300 error entries), app.2.log (300 error entries), and one entry with a 5-line stack
- Steps: Call readEntries({ level: 'error', limit: 500 }).
- Expected: It returns 500 entries: all 100 from app.log, then all 300 from app.1.log, then the 100 newest from app.2.log, sorted newest first. The stack entry is one entry whose text has 5 extra lines. malformedSkipped equals 3.
- Command: `npx vitest run tests/unit/logging/log-reader.test.ts -t TC-10`

### TC-11: Log file path and level per build type

- Covers: AC-1
- Precondition: Logger factory with electron app mocked (getPath('userData') returns a temp dir)
- Steps: Init with isPackaged=false and log one debug entry. Re-init with isPackaged=true, log one debug and one info entry. Read the file each time.
- Expected: The file path equals <tmp>/logs/app.log. In dev the debug entry is written. In production the debug entry is not written and the info entry is.
- Command: `npx vitest run tests/unit/logging/logger-config.test.ts -t TC-11`
