# SOC-28: Phase 6: Scheduler runtime, tray icon and overdue handling

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-27](SOC-27.md)
- Spec: v1 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Late posts** become overdue when they are more than 5 minutes late, checked at every tick and not only at startup.
- **Unknown results.** A page post that was being published when the app ended becomes failed with an unknown result, so that it is not posted twice.
- **Closing the window** hides the app in the tray. Quit from the tray menu or with Cmd+Q.

## Description

Scheduler in the main process ticks every 30 s while the app runs and dispatches due targets to a publisher by account type (fanpage -> publisher interface, personal -> due/reminder). Each target is claimed in a DB transaction (scheduled -> publishing) before dispatch to avoid double posting. Closing the window hides to tray (notice shown the first time); tray menu: Open, Pause/Resume scheduler, Quit. On start and on resume from sleep, targets more than 5 min late become overdue and are not auto-published; a banner shows the count with actions Post now, Reschedule, Skip. Targets left in publishing after a crash become failed with 'Unknown result, check the page' (no automatic re-post).

## Workflow

Background async loop with app lifecycle, crash recovery and overdue branch.

```mermaid
flowchart TD
  S[App start or resume] --> R[Targets in publishing become failed: unknown result]
  R --> O[Scheduled more than 5 min late become overdue]
  O --> B[Overdue banner: Post now, Reschedule, Skip]
  S --> T[Tick every 30s]
  T --> P{Paused?}
  P -->|yes| T
  P -->|no| Q[Find scheduled with time up to now]
  Q --> C[Claim in transaction as publishing]
  C --> D{Account type}
  D -->|fanpage| F[Publisher]
  D -->|personal| U[Status due and reminder]
  W[Window closed] --> Tray[Keep running in tray]
  Tray -->|Quit| X[Stop scheduler]
```

## Acceptance criteria

### AC-1

- **Given** a fanpage target scheduled at 10:00
- **When** the tick at 10:00:30 runs
- **Then** the publisher is called exactly once for it

### AC-2

- **Given** two ticks running at the same time
- **When** both see the same due target
- **Then** only one claims it and the publisher is called once

### AC-3

- **Given** the main window
- **When** the user closes it
- **Then** the app stays in the tray and keeps ticking; the first time a notice explains this; tray 'Quit' stops the scheduler and exits

### AC-4

- **Given** the app was closed from 09:00 to 12:00 with targets at 10:00 and 11:58
- **When** the app starts at 12:00
- **Then** the 10:00 target is overdue and not published, the 11:58 target is published normally, and the banner shows '1 overdue'

### AC-5

- **Given** an overdue target
- **When** the user clicks Post now, Reschedule (new time) or Skip
- **Then** it moves to publishing, scheduled at the new time, or skipped

### AC-6

- **Given** a target left in publishing after a crash
- **When** the app starts
- **Then** it becomes failed with 'Unknown result, check the page' and is not auto-retried

### AC-7

- **Given** the scheduler is paused from the tray
- **When** a target becomes due
- **Then** it is not dispatched until Resume

## Test cases

### TC-1: Due target dispatched once

- Covers: AC-1
- Precondition: Fake clock, mock publisher
- Steps: Advance to 10:00:30
- Expected: 1 call
- Command: `npx vitest run tests/unit/scheduler/runtime.test.ts -t TC-1`

### TC-2: No double claim

- Covers: AC-2
- Precondition: Temp DB, two runtime instances
- Steps: Run ticks concurrently
- Expected: 1 publisher call
- Command: `npx vitest run tests/unit/scheduler/runtime.test.ts -t TC-2`

### TC-3: Close to tray

- Covers: AC-3
- Precondition: App launched
- Steps: Close window, check app alive and tray exists, screenshot notice
- Expected: App running, notice shown
- Command: `npx playwright test tests/e2e/tray.spec.ts -g TC-3`

### TC-4: Overdue on startup

- Covers: AC-4
- Precondition: DB with targets at 10:00 and 11:58, clock 12:00
- Steps: Run startup routine
- Expected: First overdue, second dispatched
- Command: `npx vitest run tests/unit/scheduler/overdue.test.ts -t TC-4`

### TC-5: Overdue banner actions

- Covers: AC-5
- Precondition: 3 overdue targets seeded
- Steps: Post now, reschedule, skip; screenshot
- Expected: Statuses updated, banner count 0
- Command: `npx playwright test tests/e2e/overdue.spec.ts -g TC-5`

### TC-6: Crash recovery

- Covers: AC-6
- Precondition: Target in publishing
- Steps: Run startup routine
- Expected: failed with unknown result, no retry scheduled
- Command: `npx vitest run tests/unit/scheduler/overdue.test.ts -t TC-6`

### TC-7: Pause scheduler

- Covers: AC-7
- Precondition: Paused runtime, due target
- Steps: Tick, resume, tick
- Expected: 0 calls then 1
- Command: `npx vitest run tests/unit/scheduler/runtime.test.ts -t TC-7`
