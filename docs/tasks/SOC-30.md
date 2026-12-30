# SOC-30: Phase 6: Content calendar with drag and drop

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-27](SOC-27.md)
- Spec: v1 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Drafts** are listed beside the calendar and can be dragged onto it.
- **Times** are shown as 24-hour times so that the title fits in a day.

## Description

Calendar page with month and week views (local time). Items show account avatar, time, first 40 chars and a status color (scheduled, due, posted, failed, overdue). Drag a scheduled item to reschedule (month view keeps the time of day, week view uses the drop slot in 15 min steps); queue rules are checked and a rejected drop snaps back with the reason. Posted items cannot be dragged. Side panel lists drafts that can be dropped onto the calendar to schedule them. Filter by account and tag.

## Acceptance criteria

### AC-1

- **Given** targets with different statuses this month
- **When** month view opens
- **Then** each appears on its day with avatar, time and the color of its status

### AC-2

- **Given** a scheduled item on Jan 10 at 09:00
- **When** it is dragged to Jan 12 in month view
- **Then** it is rescheduled to Jan 12 09:00

### AC-3

- **Given** a drop that breaks the daily limit
- **When** the item is dropped
- **Then** it returns to its original slot and the message shows the rule and suggested slot

### AC-4

- **Given** a posted item
- **When** the user tries to drag it
- **Then** it does not move

### AC-5

- **Given** a draft in the side panel
- **When** it is dropped on Wed 14:00 in week view
- **Then** its targets become scheduled at 14:00 that day

### AC-6

- **Given** items for 3 accounts
- **When** the filter is set to one account
- **Then** only that account's items are shown

## Test cases

### TC-1: Month view rendering

- Covers: AC-1
- Precondition: Seeded targets
- Steps: Open Calendar, screenshot
- Expected: Items on correct days with colors
- Command: `npx playwright test tests/e2e/calendar.spec.ts -g TC-1`

### TC-2: Drag to reschedule

- Covers: AC-2
- Precondition: Item Jan 10 09:00
- Steps: Drag to Jan 12, screenshot
- Expected: Jan 12 09:00
- Command: `npx playwright test tests/e2e/calendar.spec.ts -g TC-2`

### TC-3: Rejected drop

- Covers: AC-3
- Precondition: Target day full
- Steps: Drop onto full day, screenshot
- Expected: Snaps back, message shown
- Command: `npx playwright test tests/e2e/calendar.spec.ts -g TC-3`

### TC-4: Posted not draggable

- Covers: AC-4
- Precondition: Posted item
- Steps: Attempt drag
- Expected: Unchanged date
- Command: `npx playwright test tests/e2e/calendar.spec.ts -g TC-4`

### TC-5: Drop draft to schedule

- Covers: AC-5
- Precondition: Draft in panel
- Steps: Drop in week view, screenshot
- Expected: Scheduled at 14:00
- Command: `npx playwright test tests/e2e/calendar.spec.ts -g TC-5`

### TC-6: Account filter

- Covers: AC-6
- Precondition: Items for 3 accounts
- Steps: Filter one
- Expected: Only that account
- Command: `npx playwright test tests/e2e/calendar.spec.ts -g TC-6`
