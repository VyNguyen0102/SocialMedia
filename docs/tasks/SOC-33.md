# SOC-33: Phase 6: Posts status view with retry and error log

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-27](SOC-27.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **The Stats sub-tab** is not shown until SOC-34 is built.

## Description

Adds a per-target status view to the Posts page, with retry, an attempt log, an 'Open post' link and bulk actions.

Layout (fits with SOC-14 and SOC-34): the Posts page has three sub-tabs: Posts | Status | Stats. 'Posts' is the SOC-14 list of posts. 'Status' is this task. 'Stats' is SOC-34. The 'New post' button sits in the page header and shows on all three sub-tabs. Each Status row has 'Edit post'. It opens the SOC-14 editor for the row's post. It is shown only when the target is draft, scheduled, overdue or failed.

Status sub-tab: one row per post_target. Columns: checkbox, account (avatar + name), post text (first 80 chars), status badge, time (scheduled_at, or posted_at for posted rows, shown in local time), last error (failed rows only), actions.
Status tabs, each with a count: All | Draft | Scheduled | Due | Overdue | Posted | Failed | Skipped. 'All' includes every status. 'publishing' targets appear under Scheduled with a spinner badge 'Publishing' and count toward Scheduled. There is no separate Publishing tab.
Sort order: Draft and Skipped by updated_at desc. Scheduled, Due and Overdue by scheduled_at asc. Posted by posted_at desc. Failed by last attempt time desc. All by updated_at desc.
Large lists: the main process paginates (LIMIT/OFFSET), 50 rows per page, with a pager that shows 'X-Y of N'. Counts come from a single GROUP BY query. The list and counts refresh when the scheduler emits a target-status-changed event.
Empty state: with no targets, every count is 0 and the list shows 'No posts yet' plus a 'New post' button. A tab with 0 rows shows 'Nothing here'.

Retry now (failed rows only), handled by the main-process service retryTarget(targetId, {confirmed}):
- Account health token_expired, logged_out or checkpoint: the button is disabled. A 'Reconnect account' link opens that account on the Accounts page. The service returns RECONNECT_REQUIRED and changes nothing.
- Scheduler paused: the button is disabled with the tooltip 'Scheduler is paused'. A banner on the Status tab has a 'Resume scheduler' button. The service returns SCHEDULER_PAUSED and changes nothing.
- Last error is the SOC-28 crash result 'Unknown result, check the page' (error_code UNKNOWN_RESULT): a confirm dialog warns 'This post may already be live. Retrying can post it twice.' and offers 'Open page' and 'Retry anyway'. Without confirmed=true the service returns CONFIRM_REQUIRED.
- Queue rules (daily limit, spacing, posting window from SOC-27) are checked the same way as any other scheduling, with time = now. If a rule blocks it, nothing changes and the UI shows the reason plus a button 'Schedule at <next free slot>'.
- Fanpage target (auto-publish): status becomes scheduled with scheduled_at = now (UTC). The next scheduler tick claims it and publishes it once.
- Personal-profile target: status becomes due with scheduled_at = now. The SOC-31 reminder/assisted flow takes over. It is never auto-published.
- The update is conditional (WHERE status = 'failed'), so a double-click cannot queue the target twice.

View log (any row): a dialog lists publish_attempts for the target, newest first. Columns: Time (attempted_at in local time), Result, Error code, Message (error_code / error_message from SOC-27; '-' when empty). With no attempts it shows 'No publish attempts yet'.

Open post (posted rows): the IPC posts:open-post takes the target id, not a URL. Main reads the permalink from the DB and opens it with shell.openExternal only if it is a valid https URL whose host is facebook.com, instagram.com, threads.net, threads.com, or a subdomain of one of these. Otherwise it returns INVALID_PERMALINK and does not call openExternal. Posted rows without a permalink (for example personal posts marked 'I posted it' in SOC-15) do not show the button. They show the label 'Posted manually' instead.

Bulk actions (on the checkbox selection, max 500 targets):
- Reschedule to a date and time: the user enters local time, which is stored as UTC. Allowed statuses: scheduled, overdue and failed (the same set as calendar drag in SOC-30). The new status is scheduled. Times earlier than now + 1 minute are rejected in the dialog with 'Choose a future time' and nothing changes. Targets are processed in order of current scheduled_at asc, then id. Each one is checked against the queue rules, and the moves already made in this batch count. So a second target on the same account at the same time is blocked by spacing. Blocked targets and targets with a status that is not allowed stay unchanged. A result dialog lists them with account, reason and, for rule blocks, the suggested next free slot.
- Unschedule: scheduled, overdue and failed targets become draft and scheduled_at is cleared. Other statuses are listed as 'Cannot unschedule: <status>' and stay unchanged.
- Delete drafts: a confirm dialog shows the count. Only draft targets are deleted (the post_targets row and its publish_attempts). Non-draft targets in the selection are listed as not deleted. The post itself is never deleted. If its last target is removed, it stays in the Posts sub-tab as a post with no target accounts.
Each bulk action returns {changed: id[], skipped: {id, reason, suggestedSlot?}[]} and the counts refresh.

## Workflow

Retry and bulk actions branch on target status, account health, scheduler state, queue rules and account type, and hand off to the async scheduler tick.

```mermaid
flowchart TD
  R[Retry now on failed target] --> H{Account health ok?}
  H -- no --> RC[Disabled: Reconnect account]
  H -- yes --> P{Scheduler paused?}
  P -- yes --> PB[Disabled: Resume scheduler banner]
  P -- no --> U{Last error UNKNOWN_RESULT?}
  U -- yes --> C{User confirms?}
  C -- no --> X[No change]
  C -- yes --> Q
  U -- no --> Q{Queue rules allow now?}
  Q -- no --> NS[Show reason + Schedule at next free slot]
  Q -- yes --> T{Account type}
  T -- fanpage --> S[status scheduled, time now] --> K[Next tick claims and publishes once]
  T -- personal --> D[status due, time now] --> A[SOC-31 reminder / assisted flow]
  B[Bulk reschedule] --> F{Time >= now + 1 min?}
  F -- no --> E[Field error, no change]
  F -- yes --> L[For each target by scheduled_at asc]
  L --> ST{Status scheduled/overdue/failed?}
  ST -- no --> SK[Listed as skipped]
  ST -- yes --> QR{Queue rules incl. batch moves}
  QR -- blocked --> SK
  QR -- ok --> MV[scheduled at new time]
```

## Acceptance criteria

### AC-1

- **Given** seeded targets: 2 draft, 3 scheduled, 1 publishing, 1 due, 1 overdue, 4 posted, 2 failed, 1 skipped
- **When** the Posts page Status sub-tab opens and each tab is clicked
- **Then** counts are All 15, Draft 2, Scheduled 4, Due 1, Overdue 1, Posted 4, Failed 2, Skipped 1; each tab lists exactly the targets of its status; the Scheduled tab shows the publishing target with a 'Publishing' spinner badge; All lists all 15

### AC-2

- **Given** no post_targets exist
- **When** the Status sub-tab opens
- **Then** every tab count is 0 and the list shows 'No posts yet' with a 'New post' button

### AC-3

- **Given** 120 posted targets with distinct posted_at and 3 scheduled targets with distinct scheduled_at
- **When** the Posted tab and then the Scheduled tab are opened
- **Then** Posted shows 50 rows sorted by posted_at desc and the pager reads '1-50 of 120'; the next page shows rows 51-100; Scheduled lists its 3 rows by scheduled_at asc

### AC-4

- **Given** a failed target on a fanpage with health ok, scheduler running, no queue rule conflict at now, last error not UNKNOWN_RESULT
- **When** 'Retry now' is clicked
- **Then** the target becomes scheduled with scheduled_at within 5 s of now (UTC); the next scheduler tick claims it and calls the publisher exactly once; a second tick does not call the publisher again; clicking Retry twice quickly still results in one publish

### AC-5

- **Given** a failed target whose account health is token_expired, logged_out or checkpoint
- **When** the row is shown and retryTarget is called directly
- **Then** 'Retry now' is disabled, a 'Reconnect account' link is shown that opens the account on the Accounts page, and the service returns RECONNECT_REQUIRED with the target unchanged

### AC-6

- **Given** a failed target whose last error_code is UNKNOWN_RESULT
- **When** 'Retry now' is clicked
- **Then** a confirm dialog with 'This post may already be live. Retrying can post it twice.' is shown; Cancel leaves the target failed; 'Retry anyway' schedules it as in AC-4; calling retryTarget without confirmed=true returns CONFIRM_REQUIRED

### AC-7

- **Given** a failed fanpage target whose account already reached its daily limit today
- **When** 'Retry now' is clicked
- **Then** the target stays failed and the UI shows the rule reason and a 'Schedule at <next free slot>' button; clicking it sets status scheduled at that slot

### AC-8

- **Given** a failed personal-profile target
- **When** 'Retry now' is clicked
- **Then** the target becomes due with scheduled_at = now and the publisher is never called for it

### AC-9

- **Given** the scheduler is paused and a failed fanpage target exists
- **When** the Failed tab is shown and retryTarget is called directly
- **Then** 'Retry now' is disabled with tooltip 'Scheduler is paused', a banner with 'Resume scheduler' is shown, and the service returns SCHEDULER_PAUSED with the target unchanged

### AC-10

- **Given** a target with 3 publish_attempts at 08:00, 08:05 and 08:20 UTC
- **When** 'View log' is clicked
- **Then** a dialog shows 3 rows ordered 08:20, 08:05, 08:00, with columns Time (local time), Result, Error code and Message taken from publish_attempts

### AC-11

- **Given** a target with no publish_attempts (for example an overdue target)
- **When** 'View log' is clicked
- **Then** the dialog shows 'No publish attempts yet' and no rows

### AC-12

- **Given** a posted target with permalink https://www.facebook.com/123/posts/456
- **When** 'Open post' is clicked (posts:open-post with the target id)
- **Then** shell.openExternal is called once with exactly that URL

### AC-13

- **Given** posted targets with permalink null, http://www.facebook.com/x, javascript:alert(1), https://evil.example.com/x and https://facebook.com.evil.com/x
- **When** posts:open-post is invoked for each
- **Then** each returns INVALID_PERMALINK and shell.openExternal is never called; in the UI, the row with a null permalink shows 'Posted manually' and no 'Open post' button

### AC-14

- **Given** selected targets: A scheduled and B overdue on account X, C failed on account Y (at its daily limit on 2027-02-01), D posted; spacing 60 min
- **When** bulk reschedule to local 2027-02-01 09:00 is applied
- **Then** A becomes scheduled at that local time, stored as UTC; B is skipped with a spacing reason because A was processed first; C is skipped with a daily-limit reason and a suggested slot; D is skipped with 'status posted cannot be rescheduled'; B, C and D are unchanged

### AC-15

- **Given** selected scheduled targets
- **When** bulk reschedule is applied with a time earlier than now + 1 minute
- **Then** the dialog shows 'Choose a future time' and no target changes

### AC-16

- **Given** the AC-14 selection in the UI
- **When** bulk reschedule is applied
- **Then** a result dialog shows '1 rescheduled, 3 skipped' and lists B, C and D with account name and reason, and the suggested slot for C

### AC-17

- **Given** selected targets: one scheduled, one overdue, one failed, one posted
- **When** bulk Unschedule is applied
- **Then** the first three become draft with scheduled_at null; the posted target is listed as 'Cannot unschedule: posted' and unchanged

### AC-18

- **Given** post P with exactly 2 targets, both draft, plus a selected scheduled target of another post
- **When** both P targets and the scheduled target are selected and 'Delete drafts' is confirmed
- **Then** P's 2 post_targets rows and their publish_attempts are deleted; P still exists and is listed in the Posts sub-tab with no target accounts; the scheduled target is listed as not deleted and unchanged; Cancel in the confirm dialog deletes nothing

### AC-19

- **Given** the app is open
- **When** the user opens Posts
- **Then** sub-tabs Posts | Status | Stats are shown; 'New post' is in the header on each sub-tab; on Status, 'Edit post' opens the SOC-14 editor for draft, scheduled, overdue and failed rows and is hidden for due, publishing, posted and skipped rows

## Test cases

### TC-1: Status tabs, counts and lists

- Covers: AC-1
- Precondition: DB seeded with 2 draft, 3 scheduled, 1 publishing, 1 due, 1 overdue, 4 posted, 2 failed, 1 skipped targets
- Steps: Open Posts > Status; read the counts; click each tab and read the row ids; screenshot All and Scheduled
- Expected: Counts All 15, Draft 2, Scheduled 4, Due 1, Overdue 1, Posted 4, Failed 2, Skipped 1; each tab lists exactly the seeded ids of that status; the publishing row has the 'Publishing' spinner badge
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-1`

### TC-2: Retry now in the UI

- Covers: AC-4
- Precondition: One failed fanpage target, health ok, scheduler running, no rule conflict
- Steps: Open the Failed tab; click 'Retry now'; screenshot
- Expected: The row moves to Scheduled with a time within 5 s of now; the Failed count drops by 1
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-2`

### TC-3: Attempt log with 3 attempts

- Covers: AC-10
- Precondition: Target with attempts at 08:00, 08:05 and 08:20 UTC
- Steps: Click 'View log'; screenshot
- Expected: 3 rows ordered 08:20, 08:05, 08:00 (shown in local time) with columns Time, Result, Error code, Message
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-3`

### TC-4: Open post with a valid permalink

- Covers: AC-12
- Precondition: shell.openExternal mocked; posted target with permalink https://www.facebook.com/123/posts/456
- Steps: Invoke the posts:open-post handler with the target id
- Expected: openExternal is called once with https://www.facebook.com/123/posts/456
- Command: `npx vitest run tests/unit/posts/open-post.test.ts -t TC-4`

### TC-5: Bulk reschedule: order, spacing, limit and status conflicts

- Covers: AC-14
- Precondition: Targets A, B, C, D as in AC-14; time zone fixed to Asia/Ho_Chi_Minh; spacing 60 min
- Steps: Call bulkReschedule([A,B,C,D], '2027-02-01T09:00' local)
- Expected: changed = [A] with scheduled_at 2027-02-01T02:00:00Z; skipped contains B (spacing), C (daily limit, suggestedSlot set) and D (status posted); B, C and D rows are unchanged in the DB
- Command: `npx vitest run tests/unit/scheduler/bulk.test.ts -t TC-5`

### TC-6: Retry then one tick dispatches exactly once

- Covers: AC-4
- Precondition: In-memory DB; failed fanpage target; mock publisher; scheduler runtime with a fake clock
- Steps: Call retryTarget twice in a row; run one tick; run a second tick
- Expected: The second retryTarget call is a no-op; after tick 1 the mock publisher was called once with the target and the target is posted; after tick 2 the call count is still 1
- Command: `npx vitest run tests/unit/posts/retry.test.ts -t TC-6`

### TC-7: Retry blocked by account health

- Covers: AC-5
- Precondition: Failed targets on accounts with health token_expired, logged_out and checkpoint
- Steps: Call retryTarget for each
- Expected: Each returns RECONNECT_REQUIRED; status and scheduled_at are unchanged
- Command: `npx vitest run tests/unit/posts/retry.test.ts -t TC-7`

### TC-8: Reconnect account shown in the UI

- Covers: AC-5
- Precondition: Failed target on a token_expired fanpage
- Steps: Open the Failed tab; screenshot; click 'Reconnect account'
- Expected: 'Retry now' is disabled; clicking the link opens the Accounts page with that account selected
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-8`

### TC-9: Unknown result needs confirmation (service)

- Covers: AC-6
- Precondition: Failed target with last error_code UNKNOWN_RESULT
- Steps: Call retryTarget without confirmed; then with confirmed=true
- Expected: The first call returns CONFIRM_REQUIRED and nothing changes; the second sets status scheduled at now
- Command: `npx vitest run tests/unit/posts/retry.test.ts -t TC-9`

### TC-10: Unknown result confirm dialog (UI)

- Covers: AC-6
- Precondition: Failed target with last error_code UNKNOWN_RESULT
- Steps: Click 'Retry now'; screenshot the dialog; click Cancel; click 'Retry now' again; click 'Retry anyway'
- Expected: The dialog shows the double-post warning; after Cancel the target is still failed; after 'Retry anyway' it is scheduled
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-10`

### TC-11: Retry blocked by a queue rule

- Covers: AC-7
- Precondition: Failed fanpage target; its account already at its daily limit today
- Steps: Call retryTarget; then call the suggested-slot schedule action
- Expected: retryTarget returns RULE_BLOCKED with the reason and nextSlot, and the target stays failed; scheduling at nextSlot sets status scheduled at nextSlot
- Command: `npx vitest run tests/unit/posts/retry.test.ts -t TC-11`

### TC-12: Retry personal-profile target goes to due

- Covers: AC-8
- Precondition: Failed personal-profile target; mock publisher; fake clock
- Steps: Call retryTarget; run one tick
- Expected: Status due, scheduled_at = now; the publisher is never called
- Command: `npx vitest run tests/unit/posts/retry.test.ts -t TC-12`

### TC-13: Retry while the scheduler is paused (service)

- Covers: AC-9
- Precondition: Scheduler paused; failed fanpage target
- Steps: Call retryTarget
- Expected: Returns SCHEDULER_PAUSED; the target is unchanged
- Command: `npx vitest run tests/unit/posts/retry.test.ts -t TC-13`

### TC-14: Retry while the scheduler is paused (UI)

- Covers: AC-9
- Precondition: Scheduler paused; failed fanpage target
- Steps: Open the Failed tab; hover 'Retry now'; screenshot; click 'Resume scheduler'
- Expected: 'Retry now' is disabled with tooltip 'Scheduler is paused'; the banner is shown; after Resume the button is enabled
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-14`

### TC-15: Attempt log empty state

- Covers: AC-11
- Precondition: Overdue target with no publish_attempts
- Steps: Click 'View log'; screenshot
- Expected: The dialog shows 'No publish attempts yet' and 0 rows
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-15`

### TC-16: Open post rejects missing or unsafe permalinks

- Covers: AC-13
- Precondition: shell.openExternal mocked; posted targets with permalink null, http://www.facebook.com/x, javascript:alert(1), https://evil.example.com/x, https://facebook.com.evil.com/x
- Steps: Invoke posts:open-post for each target id
- Expected: Each returns INVALID_PERMALINK; openExternal is called 0 times
- Command: `npx vitest run tests/unit/posts/open-post.test.ts -t TC-16`

### TC-17: Posted manually row has no Open post

- Covers: AC-13
- Precondition: Personal posted target with permalink null
- Steps: Open the Posted tab; screenshot
- Expected: The row shows 'Posted manually' and has no 'Open post' button
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-17`

### TC-18: Bulk reschedule rejects past time

- Covers: AC-15
- Precondition: 2 scheduled targets; fake clock
- Steps: Call bulkReschedule with now - 1 h and with now + 30 s
- Expected: Both calls return PAST_TIME; no rows change
- Command: `npx vitest run tests/unit/scheduler/bulk.test.ts -t TC-18`

### TC-19: Bulk reschedule result dialog lists blocked items

- Covers: AC-15, AC-16
- Precondition: Seeded A, B, C, D as in AC-14
- Steps: Select A-D; open Reschedule; enter a past time and check the error; enter 2027-02-01 09:00; apply; screenshot the result dialog
- Expected: The past time shows 'Choose a future time'; the result dialog shows '1 rescheduled, 3 skipped' and lists B, C and D with account and reason, and C's suggested slot
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-19`

### TC-20: Bulk unschedule

- Covers: AC-17
- Precondition: Targets: scheduled, overdue, failed, posted
- Steps: Call bulkUnschedule with all 4
- Expected: changed = the first 3, now draft with scheduled_at null; skipped = posted with 'Cannot unschedule: posted'
- Command: `npx vitest run tests/unit/scheduler/bulk.test.ts -t TC-20`

### TC-21: Bulk delete drafts keeps the post

- Covers: AC-18
- Precondition: Post P with 2 draft targets (one with a publish_attempt row); one scheduled target of another post
- Steps: Call bulkDeleteDrafts with all 3
- Expected: P's 2 post_targets and their publish_attempts are gone; P still exists with 0 targets; the scheduled target is in skipped and unchanged
- Command: `npx vitest run tests/unit/scheduler/bulk.test.ts -t TC-21`

### TC-22: Delete drafts confirm dialog

- Covers: AC-18
- Precondition: 2 draft targets of post P
- Steps: Select both; click 'Delete drafts'; click Cancel; check the rows; repeat and confirm; open the Posts sub-tab; screenshot
- Expected: After Cancel both rows remain; after confirming both are gone and P is listed in Posts with no target accounts
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-22`

### TC-23: Empty state

- Covers: AC-2
- Precondition: Empty DB
- Steps: Open Posts > Status; screenshot
- Expected: All 8 counts are 0; 'No posts yet' and a 'New post' button are shown
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-23`

### TC-24: Sorting and pagination

- Covers: AC-3
- Precondition: 120 posted targets with distinct posted_at; 3 scheduled targets with distinct scheduled_at
- Steps: Open Posted; read the pager and the first and last rows; go to the next page; open Scheduled; screenshot
- Expected: Pager '1-50 of 120', rows in posted_at desc order; page 2 shows rows 51-100; Scheduled rows in scheduled_at asc order
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-24`

### TC-25: Posts page sub-tabs and Edit post

- Covers: AC-19
- Precondition: One target in each status
- Steps: Open Posts; check the sub-tabs and 'New post' on each; on Status, check 'Edit post' per status; click it on the draft row; screenshot
- Expected: Sub-tabs Posts | Status | Stats are shown; 'New post' is visible on all three; 'Edit post' shows only on draft, scheduled, overdue and failed rows and opens the editor for the right post
- Command: `npx playwright test tests/e2e/posts-status.spec.ts -g TC-25`
