# SOC-31: Phase 6: Reminders and assisted flow for personal profiles at scheduled time

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-15](SOC-15.md), [SOC-28](SOC-28.md)
- Spec: v1 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Due now** is part of the 'Waiting for you' page (`/posts/waiting`), together with the overdue posts.
- **The button is called 'Post assisted'** everywhere, also in the Due now list.
- **24 hours count from the scheduled time.** Snoozing or opening a post does not extend them.
- **Snoozes** are stored in `post_targets.snoozed_until`, so they survive a restart.

## Description

When a personal-profile target is due, the scheduler sets status due and shows an OS notification 'Time to post on <account>'. Clicking it opens the app and starts the assisted posting flow for that target. A 'Due now' panel lists due items with Open assisted post, Snooze 15 min, Snooze 60 min, Skip. A due item with no action for 24 h becomes overdue.

## Workflow

Async reminder involving the user, with snooze, skip and timeout branches.

```mermaid
stateDiagram-v2
  scheduled --> due: scheduled time reached
  due --> due: snooze 15 or 60 min, notify again
  due --> posted: assisted flow, user clicks Post and confirms
  due --> skipped: user skips
  due --> overdue: no action for 24h
```

## Acceptance criteria

### AC-1

- **Given** a personal target scheduled at 10:00
- **When** the 10:00 tick runs
- **Then** status becomes due and one OS notification with the account name is shown

### AC-2

- **Given** a due notification
- **When** the user clicks it
- **Then** the main window is focused and the assisted flow starts for that target

### AC-3

- **Given** a due item
- **When** Snooze 15 min is clicked
- **Then** no notification for 15 min, then a new notification

### AC-4

- **Given** a due item untouched
- **When** 24 h pass
- **Then** it becomes overdue

### AC-5

- **Given** the Due now panel with 2 items
- **When** Skip is clicked on one
- **Then** it becomes skipped and leaves the panel

## Test cases

### TC-1: Due and notify

- Covers: AC-1
- Precondition: Fake clock, notification mock
- Steps: Tick at 10:00
- Expected: due, 1 notification
- Command: `npx vitest run tests/unit/reminders/reminders.test.ts -t TC-1`

### TC-2: Notification click opens flow

- Covers: AC-2
- Precondition: Due item, fake Facebook page
- Steps: Trigger notification click handler, screenshot
- Expected: Assisted flow tab opened
- Command: `npx playwright test tests/e2e/reminders.spec.ts -g TC-2`

### TC-3: Snooze

- Covers: AC-3
- Precondition: Fake clock
- Steps: Snooze, advance 14 then 1 min
- Expected: Notification only after 15 min
- Command: `npx vitest run tests/unit/reminders/reminders.test.ts -t TC-3`

### TC-4: Due to overdue after 24h

- Covers: AC-4
- Precondition: Fake clock
- Steps: Advance 24h
- Expected: overdue
- Command: `npx vitest run tests/unit/reminders/reminders.test.ts -t TC-4`

### TC-5: Skip in Due panel

- Covers: AC-5
- Precondition: 2 due items seeded
- Steps: Skip one, screenshot
- Expected: 1 left, skipped status
- Command: `npx playwright test tests/e2e/reminders.spec.ts -g TC-5`
