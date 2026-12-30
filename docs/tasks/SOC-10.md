# SOC-10: Phase 1: Account health checks (token expired, logged out, checkpoint)

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-8](SOC-8.md), [SOC-9](SOC-9.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Not tried with real Facebook.** All tests use a local stand-in.
- **Storage.** `last_check_failed_at` is ISO text like the other times. Known reasons are stored as codes (for example `TOKEN_EXPIRED`) and translated in the UI.
- **Personal profiles.** On every normal Facebook page of a session the login cookie decides between ok and logged_out. A two-step verification page never ends a checkpoint. A redirect can start a checkpoint but not end one.
- **Login window.** Closed on a checkpoint or verification page, the account keeps the status checkpoint. Closed on another page, the account is checked again.
- **Fanpages.** A missing or unreadable token counts as token_expired.
- **Tests.** `SMM_TEST_NO_AUTO_CHECK` turns the first check off. Packaged builds ignore it.

## Description

Health service that keeps each account's status current: unknown, ok, token_expired, logged_out, checkpoint.

Storage (migration in this task): add to accounts `last_check_error TEXT NULL` and `last_check_failed_at INTEGER NULL`. `last_checked_at` = time of the last SUCCESSFUL check only. A failed check sets last_check_error + last_check_failed_at and leaves status and last_checked_at unchanged. The next successful check clears both failure fields.

Fanpage check: GET /{page-id}?fields=id with the page token, 15 s timeout.
- 200 with id -> ok.
- Graph code 190 -> token_expired (reason 'Token expired').
- Graph code 10 or 200 -> token_expired (reason 'Permission revoked or no longer page admin').
- Graph code 100 -> token_expired (reason 'Page deleted or unavailable').
- Graph codes 4, 17, 32, 613 (rate limit), HTTP 5xx, connection errors and timeouts -> 'network-like' failure: status unchanged, failure note set.
These rules apply from any current status.

Personal profile check (cookie check on the account's partition):
- No c_user cookie for .facebook.com -> logged_out (from any status, including checkpoint).
- c_user present -> ok, EXCEPT when status is checkpoint: a cookie check never moves checkpoint to ok.

Checkpoint detection: on app 'web-contents-created', map the webContents' session to an account (partition -> account id). For every webContents of a personal account partition (login windows SOC-9, browser tabs SOC-11, assisted-post tabs SOC-15), listen to did-navigate, did-redirect-navigation and did-navigate-in-page. Only URLs whose host is facebook.com or *.facebook.com count.
- URL path contains /checkpoint/ -> checkpoint immediately (from any status).
- Status is checkpoint and the session navigates to a facebook.com URL without /checkpoint/ -> ok.
- The user can also click 'Mark resolved' on a checkpoint row -> ok.
Non-Facebook URLs never change status.

Scheduling and concurrency: a full check runs on startup, every 6 hours, and on 'Check now'. Only one run at a time: if 'Check now' is clicked or the timer fires while a run is active, no second run starts ('Check now' returns the active run). While running, the button is disabled and shows 'Checking…'. At most 5 Graph calls run in parallel.

Recovery:
- token_expired badge 'Reconnect' runs the SOC-8 Facebook Login flow, finds the page by external_id, updates that existing account's page token in the keychain, sets status ok and clears the failure note. It never creates a new account row. If the page is not in the returned list, status stays token_expired and an error 'Page not found in this Facebook login' is shown.
- logged_out badge 'Log in' and checkpoint badge 'Open' open that account's session window (SOC-9/SOC-11). When the window closes, that one account is re-checked with the rules above.

Accounts page header: 'N need attention' where N = count of accounts with status in (token_expired, logged_out, checkpoint); unknown and ok are not counted. Hidden when N = 0. Clicking it filters the list to those accounts and shows a 'Show all' link that removes the filter.

Test naming: test titles start with 'TC-n:' so each command filters exactly one test.

## Workflow

Several account states, async periodic checks, navigation events and recovery flows change status.

```mermaid
stateDiagram-v2
  [*] --> unknown
  state "any status" as any
  any --> token_expired: fanpage Graph 190 / 10 / 200 / 100
  any --> logged_out: personal, no c_user cookie
  any --> checkpoint: personal, facebook.com navigation to /checkpoint/
  unknown --> ok: fanpage Graph 200 or personal c_user present
  token_expired --> ok: Reconnect updates token (same row) or check passes
  logged_out --> ok: log in, c_user present on re-check
  checkpoint --> ok: navigation to facebook.com URL without /checkpoint/, or Mark resolved
  checkpoint --> checkpoint: cookie check with c_user present (never clears)
  any --> any: network error, timeout, rate limit, 5xx: status kept, failure note set
```

## Acceptance criteria

### AC-1

- **Given** a fanpage with status ok or unknown whose token returns Graph error code 190
- **When** a check runs
- **Then** status becomes token_expired, last_check_error is 'Token expired' and the row badge shows 'Reconnect'

### AC-2

- **Given** a fanpage whose Graph call returns error code 10, 200 or 100
- **When** a check runs
- **Then** status becomes token_expired with last_check_error 'Permission revoked or no longer page admin' (10, 200) or 'Page deleted or unavailable' (100)

### AC-3

- **Given** a personal profile with status ok, unknown or logged_out
- **When** a check runs
- **Then** status becomes logged_out if no c_user cookie exists for .facebook.com, otherwise ok

### AC-4

- **Given** a personal profile session (login window, browser tab or assisted-post tab)
- **When** it fires did-navigate, did-redirect-navigation or did-navigate-in-page to a facebook.com or *.facebook.com URL whose path contains /checkpoint/
- **Then** status becomes checkpoint immediately; a URL with /checkpoint/ on any other host does not change status

### AC-5

- **Given** a personal profile in checkpoint with a c_user cookie present
- **When** a periodic or manual check runs
- **Then** status stays checkpoint; it becomes ok only when that session navigates to a facebook.com URL without /checkpoint/ or the user clicks 'Mark resolved'

### AC-6

- **Given** a Graph call fails with a connection error, a timeout over 15 s, HTTP 5xx or Graph code 4, 17, 32 or 613
- **When** a check runs
- **Then** status and last_checked_at are unchanged, last_check_error and last_check_failed_at are set, and the row shows 'Last check failed' with that time

### AC-7

- **Given** an account with a failure note
- **When** the next check succeeds
- **Then** last_check_error and last_check_failed_at are cleared and last_checked_at is set to the check time

### AC-8

- **Given** the app is open
- **When** startup, every 6 hours, or 'Check now' is clicked
- **Then** a check runs for all accounts

### AC-9

- **Given** a check run is active
- **When** 'Check now' is clicked or the 6 h timer fires
- **Then** no second run starts, the button is disabled and shows 'Checking…', and no more than 5 Graph calls are in flight at once

### AC-10

- **Given** a fanpage in token_expired
- **When** the user clicks 'Reconnect' and completes Facebook Login
- **Then** the existing row (matched by external_id) gets the new token, status ok, failure note cleared, and the accounts row count is unchanged; if the page is not returned, status stays token_expired and 'Page not found in this Facebook login' is shown

### AC-11

- **Given** a personal profile in logged_out or checkpoint
- **When** the user clicks 'Log in' or 'Open'
- **Then** that account's session window opens and, when it closes, that account is re-checked using AC-3 and AC-5 rules

### AC-12

- **Given** accounts with statuses ok, unknown, token_expired and checkpoint (one each)
- **When** the Accounts page opens
- **Then** the header shows '2 need attention'; clicking it lists only the token_expired and checkpoint accounts with a 'Show all' link that restores the full list; with 0 such accounts the header is hidden

## Test cases

### TC-1: Graph 190 sets token_expired from any status

- Covers: AC-1
- Precondition: In-memory DB with migrations; fanpages A (ok) and B (unknown); Graph mock returns error 190
- Steps: Run health check; read rows; compute badge for each
- Expected: Both token_expired, last_check_error 'Token expired', badge label 'Reconnect'
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-1:`

### TC-2: Cookie check sets logged_out or ok

- Covers: AC-3
- Precondition: Personal profiles: P1 ok without c_user, P2 unknown without c_user, P3 logged_out with c_user, P4 unknown with c_user
- Steps: Run health check
- Expected: P1, P2 logged_out; P3, P4 ok
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-2:`

### TC-3: Checkpoint detected on all navigation kinds, Facebook hosts only

- Covers: AC-4
- Precondition: Personal profile ok; app 'web-contents-created' mock creates a webContents in its partition; a second webContents in an unmapped partition
- Steps: Emit did-navigate to https://www.facebook.com/checkpoint/123; reset to ok; emit did-redirect-navigation to https://m.facebook.com/checkpoint/abc; reset; emit did-navigate-in-page to https://www.facebook.com/checkpoint/x; reset; emit did-navigate to https://example.com/checkpoint/1; emit facebook checkpoint URL on the unmapped webContents
- Expected: First three set checkpoint; example.com and unmapped partition leave status ok
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-3:`

### TC-4: Network-like failures keep status

- Covers: AC-6
- Precondition: Fanpages ok with last_checked_at T0; fake timers; Graph mock variants: ECONNREFUSED, no reply (advance 15 s), HTTP 503, Graph code 4, 17, 32, 613
- Steps: Run a check per variant
- Expected: Every case: status ok, last_checked_at T0, last_check_error and last_check_failed_at set; row view model shows 'Last check failed' with that time
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-4:`

### TC-5: Check schedule

- Covers: AC-8
- Precondition: Fake timers, 2 accounts
- Steps: Start service, advance 6 h, wait, call checkNow
- Expected: 3 runs, each checking both accounts
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-5:`

### TC-6: Needs attention header and filter

- Covers: AC-12
- Precondition: Seeded 1 ok, 1 unknown, 1 token_expired, 1 checkpoint
- Steps: Open Accounts, screenshot; click header, screenshot; click 'Show all', screenshot; set all to ok, reload, screenshot
- Expected: '2 need attention'; filtered list shows 2 rows; 'Show all' shows 4; header hidden when all ok
- Command: `npx playwright test tests/e2e/health.spec.ts -g TC-6`

### TC-10: Graph 10, 200, 100 set token_expired with reason

- Covers: AC-2
- Precondition: Three ok fanpages; Graph mock returns 10, 200, 100 respectively
- Steps: Run health check
- Expected: All token_expired; reasons 'Permission revoked or no longer page admin' (10, 200) and 'Page deleted or unavailable' (100)
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-10:`

### TC-11: Checkpoint exit rules

- Covers: AC-5
- Precondition: Personal profile in checkpoint with c_user present
- Steps: Run check; emit did-navigate to https://www.facebook.com/checkpoint/2; emit did-navigate to https://www.facebook.com/; set checkpoint again; call markResolved
- Expected: Stays checkpoint after check and after checkpoint URL; ok after facebook.com home; ok after markResolved
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-11:`

### TC-12: Failure note cleared on success

- Covers: AC-7
- Precondition: Fanpage ok with last_check_error and last_check_failed_at set; Graph mock returns 200
- Steps: Run check at fake time T1
- Expected: last_check_error and last_check_failed_at null, last_checked_at T1
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-12:`

### TC-13: No overlapping runs, max 5 parallel Graph calls

- Covers: AC-9
- Precondition: 12 fanpages; Graph mock holds responses until released and records in-flight count
- Steps: Call checkNow; call checkNow again and fire the 6 h timer while pending; read isRunning; release responses
- Expected: Second checkNow returns the same run, timer tick skipped, isRunning true during run then false, max in-flight 5, each page checked once
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-13:`

### TC-14: Reconnect updates existing row

- Covers: AC-10
- Precondition: Fanpage external_id 111 in token_expired with failure note; SOC-8 connect mock returns pages 111 and 222
- Steps: Call reconnect(account); then repeat with connect mock returning only 222
- Expected: First: token for 111 updated in secret store, status ok, note cleared, row count unchanged, 222 not added. Second: status stays token_expired, error 'Page not found in this Facebook login'
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-14:`

### TC-15: Log in / Open re-checks on window close

- Covers: AC-11
- Precondition: P1 logged_out, P2 checkpoint; session window mock
- Steps: Call openForRecovery(P1), add c_user, emit closed; call openForRecovery(P2) with c_user, emit closed
- Expected: Window opened with each account's partition; P1 ok after close; P2 stays checkpoint
- Command: `npx vitest run tests/unit/health/health-service.test.ts -t TC-15:`
