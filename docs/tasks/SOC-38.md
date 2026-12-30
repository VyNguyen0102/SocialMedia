# SOC-38: Phase 7: Threads (Threads API)

- Status: Done
- Depends on: [SOC-36](SOC-36.md)
- Spec: v1 (draft)

## Implementation notes

- Images and videos need a connected Facebook page that keeps the files while Threads loads them. Without one, the post fails with a clear message.
- Threads needs its own App ID, App Secret and redirect URI (Settings > Threads).
- The token is renewed by the account check in its last 7 days.
- Not checked with a real account.

## Description

Threads adapter. Settings > Threads: Threads App ID, App Secret (secret store), redirect URI registered in the user's Meta app (any https URL; the app intercepts the redirect in the login window). OAuth with threads_basic and threads_content_publish, exchange for a long-lived token (60 days) and refresh it when less than 7 days remain. Publish via containers: text (max 500 chars), image, video (poll until FINISHED), carousel 2-20. Token errors set the account to token_expired.

## Workflow

OAuth plus token refresh lifecycle and async container publishing.

```mermaid
sequenceDiagram
  participant U as User
  participant A as App
  participant T as Threads API
  U->>A: Add Threads account
  A->>T: OAuth in login window
  T-->>A: Redirect with code, intercepted
  A->>T: Exchange for short then long-lived token
  A->>A: Save account and token
  loop daily
    A->>T: Refresh if under 7 days left
  end
  A->>T: Create container, poll, threads_publish
  T-->>A: Post id or error
```

## Acceptance criteria

### AC-1

- **Given** Threads App ID, secret and redirect URI set
- **When** the user approves in the login window
- **Then** the redirect is intercepted, a long-lived token is stored and the account is added with platform threads

### AC-2

- **Given** a token expiring in 6 days
- **When** the daily refresh check runs
- **Then** the token is refreshed and the new expiry saved; a refresh error sets status token_expired

### AC-3

- **Given** a text post of 500 chars
- **When** it is published
- **Then** a TEXT container is created and published and the target becomes posted

### AC-4

- **Given** a text of 501 chars targeting Threads
- **When** it is validated
- **Then** it is blocked with '501 / 500 characters'

### AC-5

- **Given** a video post
- **When** the container reports ERROR
- **Then** the target fails with the API error message

## Test cases

### TC-1: Connect Threads

- Covers: AC-1
- Precondition: Mock OAuth and Threads API
- Steps: Run connect flow
- Expected: Account added, token stored
- Command: `npx vitest run tests/unit/platforms/threads.test.ts -t TC-1`

### TC-2: Token refresh

- Covers: AC-2
- Precondition: Token expiring in 6 days; mock refresh ok then error
- Steps: Run refresh twice
- Expected: New expiry; then token_expired
- Command: `npx vitest run tests/unit/platforms/threads.test.ts -t TC-2`

### TC-3: Publish text

- Covers: AC-3
- Precondition: Mock API
- Steps: Publish 500-char text
- Expected: Container + publish, posted
- Command: `npx vitest run tests/unit/platforms/threads.test.ts -t TC-3`

### TC-4: Length limit

- Covers: AC-4
- Precondition: Seeded Threads account
- Steps: Enter 501 chars in editor, screenshot
- Expected: Blocked with counter
- Command: `npx playwright test tests/e2e/threads.spec.ts -g TC-4`

### TC-5: Video container error

- Covers: AC-5
- Precondition: Mock container ERROR
- Steps: Publish video
- Expected: Failed with API message
- Command: `npx vitest run tests/unit/platforms/threads.test.ts -t TC-5`
