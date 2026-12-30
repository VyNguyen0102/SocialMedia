# SOC-37: Phase 7: Instagram business accounts (Graph API)

- Status: Done
- Depends on: [SOC-36](SOC-36.md)
- Spec: v1 (draft)

## Implementation notes

- Images are first uploaded unpublished to the linked Facebook page, because Instagram only loads public addresses. They are deleted afterwards. Videos are sent directly.
- When the daily limit is reached, the post is tried again every hour, and this does not count as an attempt.
- A carousel has at most 10 items, as specified.
- Not checked with a real account.

## Description

Instagram adapter. Connect: for connected Facebook pages, read instagram_business_account and add them as accounts (platform instagram, type business) after requesting instagram_basic and instagram_content_publish. Publish via containers: image (POST /{ig-id}/media image_url, then media_publish), carousel 2-10 items, reels video (poll container status_code until FINISHED, max 5 min). Media must be reachable by URL: upload local files as unpublished photos on the linked page or a temporary host chosen during implementation and documented. Text-only posts are blocked; caption max 2,200 chars. Check content_publishing_limit before publishing.

## Workflow

Async container flow with polling and limit checks.

```mermaid
flowchart TD
  A[Target due] --> L{Publishing limit left?}
  L -->|no| RS[Retry later, reason quota]
  L -->|yes| C[Create containers]
  C --> P[Poll status every 5s]
  P -->|FINISHED| PUB[media_publish] --> OK[posted]
  P -->|ERROR or 5 min| F[failed]
```

## Acceptance criteria

### AC-1

- **Given** a connected page linked to IG account 178
- **When** 'Add Instagram' is used
- **Then** IG account 178 is added with platform instagram, type business

### AC-2

- **Given** an image post
- **When** it is published
- **Then** a container is created, then media_publish is called with its id and the target becomes posted

### AC-3

- **Given** a reels video whose container stays IN_PROGRESS for 5 min
- **When** publishing
- **Then** the target fails with 'Instagram processing timed out'

### AC-4

- **Given** a text-only post or a 2,201-char caption targeting Instagram
- **When** it is saved for scheduling
- **Then** it is blocked with 'Instagram needs an image or video' or the length error

### AC-5

- **Given** the publishing limit is used up
- **When** the target is due
- **Then** it is rescheduled with reason 'Instagram daily publishing limit reached'

### AC-6

- **Given** a carousel of 11 items
- **When** it is validated
- **Then** it is blocked with 'Carousel allows 2-10 items'

## Test cases

### TC-1: Connect IG account

- Covers: AC-1
- Precondition: Mock Graph with linked IG
- Steps: Run connect
- Expected: Account added
- Command: `npx vitest run tests/unit/platforms/instagram.test.ts -t TC-1`

### TC-2: Publish image

- Covers: AC-2
- Precondition: Mock Graph
- Steps: Publish
- Expected: Container then publish, posted
- Command: `npx vitest run tests/unit/platforms/instagram.test.ts -t TC-2`

### TC-3: Reels timeout

- Covers: AC-3
- Precondition: Mock stuck container, fake timers
- Steps: Publish, advance 5 min
- Expected: Failed with timeout
- Command: `npx vitest run tests/unit/platforms/instagram.test.ts -t TC-3`

### TC-4: Editor validation for Instagram

- Covers: AC-4
- Precondition: Seeded IG account
- Steps: Try text-only post, screenshot
- Expected: Blocked with message
- Command: `npx playwright test tests/e2e/instagram.spec.ts -g TC-4`

### TC-5: Quota reached

- Covers: AC-5
- Precondition: Mock limit used up
- Steps: Publish
- Expected: Rescheduled with reason
- Command: `npx vitest run tests/unit/platforms/instagram.test.ts -t TC-5`

### TC-6: Carousel size

- Covers: AC-6
- Precondition: Validator
- Steps: Validate 11 items
- Expected: Error
- Command: `npx vitest run tests/unit/platforms/instagram.test.ts -t TC-6`
