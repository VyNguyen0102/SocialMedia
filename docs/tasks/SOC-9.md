# SOC-9: Phase 1: Personal profiles as isolated persistent browser sessions

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-7](SOC-7.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Not tried with real Facebook.** All tests use a local stand-in.
- **Login detection.** The login cookie arrives before the page it leads to. After a cookie change the app waits 1 second and until the page has loaded, so a checkpoint page is not taken for a finished login.
- **Folder removal.** It uses the `pending_cleanup` table of SOC-7. There is no `pending_partition_deletions` list. The folder can exist again after quitting, without login data, until the next start (see SOC-7).

## Description

'Add personal profile' asks for a display name. The name is trimmed and must be 1-100 characters. Empty or whitespace-only names are rejected. Duplicate display names are allowed. The app creates an account with type personal, status logged_out and partition persist:acct-<uuid>, where uuid is a lowercase v4 uuid. It then opens a login window on the login URL in that partition.

Login window security: no preload, nodeIntegration false, contextIsolation true, sandbox true. window.open and target=_blank links load in the same window (setWindowOpenHandler denies new windows and navigates the current one). Navigation to any scheme other than http or https is blocked. There is at most one login window per account; opening it again focuses the existing one.

Login detection: login succeeds only when both are true: (a) a c_user cookie exists for the configured cookie domain, and (b) the current URL path does not contain /checkpoint/ or two_step_verification. The check runs on every cookie change and every navigation in the window. Otherwise the window stays open. On success: status becomes ok, the c_user value is saved as accounts.external_id, session.cookies.flushStore() is called, the window closes, and the account row updates. If another personal profile already has the same external_id, both accounts are kept and the row shows the warning 'Same Facebook user as <other name>'.

Config: the login URL and the cookie domain are injectable. Production uses https://www.facebook.com/ and .facebook.com. Tests use the fake page's URL and host. A c_user cookie on any other domain is ignored.

Login not finished: if the user closes the window without a successful login, or the page fails to load (did-fail-load on the main frame), the account is kept. Status becomes logged_out. If the window was on a checkpoint or two_step_verification page when it closed, status becomes checkpoint. Rows with status logged_out or checkpoint show a 'Log in' action. It reopens the login window in the same partition. The health check (SOC-10) uses the same action.

Persistence: sessions persist across restarts because the partition starts with persist:. flushStore() is called on every login success and on before-quit for every personal partition. Chromium does not keep session cookies (no expiry) across restarts. So the fake page in tests sets c_user with Max-Age, as Facebook does.

Delete: personal profiles are deleted only through the SOC-7 account delete service. Its rules apply. Delete is blocked while the account has scheduled or due targets, and nothing is cleared in that case. Draft targets are deleted. Posted history is kept. After the DB delete the app does these steps in order: (1) close every webContents that uses the partition (the login window and SOC-11 browser tabs); (2) session.clearStorageData() and flushStore(); (3) remove the folder userData/Partitions/acct-<uuid> (lowercase uuid). If removal fails (for example a file locked on Windows), the path is saved in the settings key pending_partition_deletions and a warning is logged. On the next start the app retries those removals before any session is created, and removes each path from the list once it is gone.

## Workflow

Login has several states (logged_out, checkpoint, ok), an async detection step that waits for the user, and a delete flow with retry on the next start.

```mermaid
stateDiagram-v2
  [*] --> logged_out: Add personal profile (valid name)
  logged_out --> LoginWindow: window opens / 'Log in' action
  checkpoint --> LoginWindow: 'Log in' action
  LoginWindow --> LoginWindow: c_user set but URL is /checkpoint/ or two_step_verification
  LoginWindow --> ok: c_user on cookie domain AND URL not checkpoint/2FA (save external_id, flushStore, close window)
  LoginWindow --> logged_out: closed or load failed
  LoginWindow --> checkpoint: closed while on checkpoint/2FA page
  ok --> Deleting: delete via SOC-7 service
  logged_out --> Deleting
  checkpoint --> Deleting
  Deleting --> ok: blocked (scheduled or due targets)
  Deleting --> Cleanup: DB delete done
  Cleanup --> [*]: close webContents, clearStorageData, folder removed
  Cleanup --> PendingRetry: folder removal failed
  PendingRetry --> [*]: removed on next start before sessions are created
```

## Acceptance criteria

### AC-1

- **Given** the Add personal profile dialog
- **When** the user enters 'Lan personal' and confirms
- **Then** an account row exists with type personal, status logged_out and a partition matching ^persist:acct-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$, and a login window opens on the login URL whose webContents.session is session.fromPartition(account.partition)

### AC-2

- **Given** profiles A and B
- **When** a cookie is set in A's partition
- **Then** B's partition does not contain that cookie

### AC-3

- **Given** an open login window
- **When** a c_user cookie for the configured cookie domain appears and the current URL contains neither /checkpoint/ nor two_step_verification
- **Then** the DB status is ok, external_id equals the c_user value, flushStore() was called, the login window is closed (window count goes down by 1), and the row's status badge text changes to the ok label

### AC-4

- **Given** a profile logged in with a c_user cookie that has a Max-Age
- **When** the app quits and is relaunched with the same userData folder
- **Then** the c_user cookie is still present in the profile's partition and the status is still ok

### AC-5

- **Given** a profile with no scheduled or due targets
- **When** it is deleted through the SOC-7 account delete service
- **Then** all webContents using its partition are closed, the folder userData/Partitions/acct-<lowercase uuid> no longer exists, the partition has no cookies, its draft targets are deleted and its posted history is kept

### AC-6

- **Given** an open login window
- **When** the page sets c_user and redirects to a URL containing /checkpoint/ (or two_step_verification)
- **Then** the window stays open and the status is not ok; when the page then navigates to a normal URL while c_user still exists, the status becomes ok and the window closes

### AC-7

- **Given** an open login window with no successful login
- **When** the user closes the window
- **Then** the account is kept with status logged_out (or checkpoint if the window was on a checkpoint or two_step_verification page), and the row shows a 'Log in' action that opens a login window using the same partition

### AC-8

- **Given** the login URL does not load
- **When** the main frame fires did-fail-load
- **Then** the account is kept with status logged_out, the window shows an error with a Retry button, and the row shows the 'Log in' action

### AC-9

- **Given** the Add personal profile dialog
- **When** the name is empty, whitespace only, or longer than 100 characters after trimming
- **Then** confirm is rejected with a validation message, no account is created and no window opens; a name equal to an existing account's name is accepted

### AC-10

- **Given** the cookie domain is configured as the fake page host
- **When** a c_user cookie is set on a different domain
- **Then** login is not detected and the status stays logged_out

### AC-11

- **Given** personal profile A has external_id 1000
- **When** profile B logs in and its c_user is 1000
- **Then** both accounts are kept with status ok and B's row shows the warning 'Same Facebook user as <A's name>'

### AC-12

- **Given** a personal profile with a scheduled or due target
- **When** the user deletes it
- **Then** the SOC-7 service blocks the delete with its message, the account row stays, and its cookies and partition folder are unchanged

### AC-13

- **Given** removing the partition folder fails during delete
- **When** the app starts next time
- **Then** the path was saved in pending_partition_deletions, the app removes it before any session is created, and the path is removed from the list once the folder is gone

### AC-14

- **Given** a login window
- **When** its webPreferences and navigation handlers are inspected
- **Then** preload is not set, nodeIntegration is false, contextIsolation is true, sandbox is true; window.open loads the URL in the same window and creates no new BrowserWindow; navigation to a non-http(s) URL (e.g. file: or fbapp:) is blocked

## Test cases

### TC-1: Create profile opens login window in its partition

- Covers: AC-1
- Precondition: Fake login page server; login URL and cookie domain set to the fake server
- Steps: Add personal profile 'Lan personal'. Screenshot the dialog and the login window. In the main process (electronApp.evaluate) compare the login window's webContents.session with session.fromPartition(account.partition). Read the DB row.
- Expected: Row has type personal, status logged_out, partition matches the lowercase uuid regex; the window session is the same object as session.fromPartition(partition); the window URL is the fake login URL
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-1`

### TC-2: Sessions are isolated

- Covers: AC-2
- Precondition: Two personal profiles A and B
- Steps: Set cookie x=1 in A's partition, read cookies in B's partition
- Expected: B has no cookie named x
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-2`

### TC-3: Login detected by c_user on the configured domain

- Covers: AC-3
- Precondition: Fake page sets c_user=1000 with Max-Age on submit and goes to /home
- Steps: Count windows. Submit the fake login. Screenshot the account list. Read the DB row and the badge text. Check the flushStore spy.
- Expected: DB status ok, external_id 1000, window count is 1 lower, badge text changed from the logged_out label to the ok label, flushStore called
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-3`

### TC-4: Login persists across restart

- Covers: AC-4
- Precondition: Profile logged in through the fake page, which sets c_user with Max-Age=86400
- Steps: Quit the app, relaunch with the same userData, read cookies in the partition and the DB status
- Expected: c_user present with value 1000, status ok
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-4`

### TC-5: Delete clears session and folder

- Covers: AC-5
- Precondition: Logged-in profile with an open SOC-11 browser tab, one draft target and one posted target
- Steps: Delete via the account delete service. FIRST check that userData/Partitions/acct-<uuid> does not exist. Only then call session.fromPartition and read cookies. Check open webContents and the DB.
- Expected: Folder gone before fromPartition is called; no webContents use the partition; no cookies; draft target deleted; posted history row kept
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-5`

### TC-6: Checkpoint after c_user keeps window open

- Covers: AC-6
- Precondition: Fake page sets c_user with Max-Age and redirects to /checkpoint/
- Steps: Submit the fake login. Wait 2 s. Screenshot. Check the window and the DB status. Click 'Continue' on the fake checkpoint page, which goes to /home.
- Expected: While on /checkpoint/ the window is open and status is not ok; after /home the status is ok and the window is closed
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-6`

### TC-7: Closing without login keeps account and shows Log in

- Covers: AC-7
- Precondition: New profile with the login window open
- Steps: Close the window. Screenshot the row. Click 'Log in'. Check the new window's session in the main process. Then in a second run, go to the fake /checkpoint/ page and close the window.
- Expected: Account kept with status logged_out; 'Log in' opens a window with session.fromPartition(same partition); closing on /checkpoint/ gives status checkpoint
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-7`

### TC-8: Login page fails to load

- Covers: AC-8
- Precondition: Login URL points to a closed port
- Steps: Add a profile. Screenshot the login window. Close it. Read the DB row.
- Expected: Window shows the error and a Retry button; account kept with status logged_out; row shows 'Log in'
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-8`

### TC-9: Name validation

- Covers: AC-9
- Precondition: Account service with an existing account named 'Lan personal'
- Steps: Create with '', '   ', 101 characters, 100 characters, and 'Lan personal'
- Expected: First three rejected with a validation error and no row created; 100 characters and the duplicate name are accepted
- Command: `npx vitest run tests/unit/accounts/personal-profile.test.ts -t TC-9`

### TC-10: c_user on another domain is ignored

- Covers: AC-10
- Precondition: Login detector with cookie domain set to the fake host
- Steps: Emit a cookie change for c_user on other.test, then on the fake host
- Expected: No login for other.test; login detected for the fake host
- Command: `npx vitest run tests/unit/accounts/login-detector.test.ts -t TC-10`

### TC-11: Duplicate Facebook user id warning

- Covers: AC-11
- Precondition: Profile A with external_id 1000
- Steps: Log in profile B through the fake page that sets c_user=1000. Screenshot B's row.
- Expected: Both accounts kept with status ok; B's row shows 'Same Facebook user as <A's name>'
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-11`

### TC-12: Delete blocked with scheduled targets

- Covers: AC-12
- Precondition: Logged-in profile with one scheduled target
- Steps: Delete the profile. Read the DB row, cookies and folder.
- Expected: Blocked with the SOC-7 message; row kept; c_user still present; folder still exists
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-12`

### TC-13: Locked folder is removed on next start

- Covers: AC-13
- Precondition: Partition cleanup with a fake fs whose rm throws EBUSY the first time
- Steps: Run delete cleanup, read pending_partition_deletions. Run the startup retry with rm working. Check the order of calls against the session factory.
- Expected: Path saved after the failure; on startup rm runs before any session is created; the list is empty after success
- Command: `npx vitest run tests/unit/accounts/partition-cleanup.test.ts -t TC-13`

### TC-14: Login window security settings

- Covers: AC-14
- Precondition: Login window open on the fake page, which has a target=_blank link, a window.open button and a file: link
- Steps: Read webPreferences in the main process. Click each link. Count windows and read the URL.
- Expected: No preload, nodeIntegration false, contextIsolation true, sandbox true; _blank and window.open load in the same window with no new window; the file: link is blocked and the URL is unchanged
- Command: `npx playwright test tests/e2e/personal-profile.spec.ts -g TC-14`
