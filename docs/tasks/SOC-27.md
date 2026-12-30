# SOC-27: Phase 6: Scheduling core (status machine, queue rules, retry, error log)

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-6](SOC-6.md), [SOC-14](SOC-14.md)
- Spec: v1 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Code.** Rules in `src/shared/scheduler/` (`status.ts`, `slots.ts`), storage in `src/main/scheduler/targets.ts`, migration `007_scheduler.sql`.
- **Limits per account** are edited with 'Posting limits' in the account list.

## Description

Pure logic plus repository for post_targets: statuses draft, scheduled, publishing, due (personal waiting for user), posted, failed, overdue, skipped with an allowed-transition table. Per-account settings: daily limit (default 5, range 1-50), minimum spacing (default 60 min), posting window (default 08:00-22:00). schedule() validates limits and returns the next free slot on conflict; addToQueue() picks the next free slot. Retry: auto retry for retryable errors up to 3 times with backoff 1, 5, 15 min; manual retry any time. publish_attempts table logs every attempt (time, account, result, error code, message). Times stored in UTC, shown in local time.

## Workflow

Several post states with retries and overdue handling.

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> scheduled: schedule or add to queue
  scheduled --> draft: unschedule
  scheduled --> publishing: due, fanpage
  scheduled --> due: due, personal profile
  scheduled --> overdue: missed while app closed
  publishing --> posted
  publishing --> failed
  failed --> scheduled: auto retry max 3 or manual retry
  due --> posted: user confirms
  due --> skipped
  overdue --> scheduled: reschedule
  overdue --> publishing: post now
  overdue --> skipped
```

## Acceptance criteria

### AC-1

- **Given** the transition table
- **When** a disallowed transition such as posted -> scheduled is requested
- **Then** it throws 'Invalid transition posted -> scheduled' and the row is unchanged

### AC-2

- **Given** an account with limit 3 and 3 posts on 2027-01-10
- **When** a 4th is scheduled that day
- **Then** it is rejected with 'Daily limit 3 reached' and the next free slot on 2027-01-11 is suggested

### AC-3

- **Given** spacing 60 min and a post at 10:00
- **When** another is scheduled at 10:30
- **Then** it is rejected and 11:00 is suggested

### AC-4

- **Given** window 08:00-22:00 at 21:30 with a post at 21:00
- **When** addToQueue runs
- **Then** the slot is the next day 08:00

### AC-5

- **Given** a target failing with a retryable error
- **When** it fails 1, 2 and 3 times
- **Then** it is rescheduled at +1, +5 and +15 min; after the 4th failure it stays failed with attempts=4

### AC-6

- **Given** any publish attempt
- **When** it finishes
- **Then** a publish_attempts row stores time, account, result, error code and message

### AC-7

- **Given** a schedule at 2027-03-28 02:30 Europe/Berlin local time (DST gap)
- **When** it is saved
- **Then** it is stored as the next valid local time 03:30 converted to UTC, and shown as 03:30

## Test cases

### TC-1: Invalid transition

- Covers: AC-1
- Precondition: Posted target
- Steps: Transition to scheduled
- Expected: Throws, row unchanged
- Command: `npx vitest run tests/unit/scheduler/status-machine.test.ts -t TC-1`

### TC-2: Daily limit

- Covers: AC-2
- Precondition: 3 posts on a day
- Steps: Schedule 4th
- Expected: Rejected with next-day suggestion
- Command: `npx vitest run tests/unit/scheduler/queue-rules.test.ts -t TC-2`

### TC-3: Spacing

- Covers: AC-3
- Precondition: Post at 10:00
- Steps: Schedule 10:30
- Expected: Rejected, 11:00 suggested
- Command: `npx vitest run tests/unit/scheduler/queue-rules.test.ts -t TC-3`

### TC-4: Posting window

- Covers: AC-4
- Precondition: Clock 21:30
- Steps: addToQueue
- Expected: Next day 08:00
- Command: `npx vitest run tests/unit/scheduler/queue-rules.test.ts -t TC-4`

### TC-5: Retry backoff

- Covers: AC-5
- Precondition: Fake clock
- Steps: Fail 4 times
- Expected: +1, +5, +15 min then failed
- Command: `npx vitest run tests/unit/scheduler/retry.test.ts -t TC-5`

### TC-6: Attempt log

- Covers: AC-6
- Precondition: Temp DB
- Steps: Record success and failure
- Expected: 2 rows with fields
- Command: `npx vitest run tests/unit/scheduler/retry.test.ts -t TC-6`

### TC-7: DST gap

- Covers: AC-7
- Precondition: TZ fixed to Europe/Berlin inside the test
- Steps: Schedule 02:30 on DST day
- Expected: 03:30 local
- Command: `npx vitest run tests/unit/scheduler/timezone.test.ts -t TC-7`
