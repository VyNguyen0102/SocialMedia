# SOC-32: Phase 6: Telegram bot reminders (optional)

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-28](SOC-28.md)
- Spec: v1 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Code.** `src/main/notify/`. The token is an app secret named `telegram.bot_token`.
- **Proxy.** An optional proxy address was added; without one the system's proxy is used.
- **Snoozed reminders** are sent to Telegram again when they come back.
- **Tested against a fake server only**, never against the real Telegram.

## Description

Settings > Notifications > Telegram: enable toggle, bot token (secret store), chat ID, 'Send test message'. When enabled, the app sends via the Telegram Bot API sendMessage: personal-profile due reminders (account name, scheduled time, first 200 chars of text) and fanpage publish failures (account, error). Outgoing only, works only while the app is running. A failed send is retried once after 30 s and then logged.

## Acceptance criteria

### AC-1

- **Given** valid token and chat ID
- **When** 'Send test message' is clicked
- **Then** sendMessage is called and 'Sent' is shown; on an API error the Telegram description is shown

### AC-2

- **Given** Telegram enabled
- **When** a personal target becomes due
- **Then** one message with account name, local time and text cut to 200 chars is sent

### AC-3

- **Given** Telegram enabled
- **When** a fanpage target becomes failed
- **Then** one message with account name and error text is sent

### AC-4

- **Given** the Telegram API returns 500
- **When** a message is sent
- **Then** it is retried once after 30 s, then a warning is logged; the scheduler keeps running

### AC-5

- **Given** Telegram disabled
- **When** targets become due or failed
- **Then** no request is sent to Telegram

## Test cases

### TC-1: Test message

- Covers: AC-1
- Precondition: Mock Telegram API ok and 401
- Steps: Run test send for both
- Expected: Sent; error description shown
- Command: `npx vitest run tests/unit/notify/telegram.test.ts -t TC-1`

### TC-2: Due reminder message

- Covers: AC-2
- Precondition: Mock API, 500-char text
- Steps: Emit due event
- Expected: 1 message, text 200 chars
- Command: `npx vitest run tests/unit/notify/telegram.test.ts -t TC-2`

### TC-3: Failure message

- Covers: AC-3
- Precondition: Mock API
- Steps: Emit failed event
- Expected: Message with error
- Command: `npx vitest run tests/unit/notify/telegram.test.ts -t TC-3`

### TC-4: Retry once then log

- Covers: AC-4
- Precondition: Mock 500, fake timers
- Steps: Send, advance 30 s
- Expected: 2 calls, warning logged
- Command: `npx vitest run tests/unit/notify/telegram.test.ts -t TC-4`

### TC-5: Disabled sends nothing

- Covers: AC-5
- Precondition: Disabled setting
- Steps: Emit events
- Expected: 0 calls
- Command: `npx vitest run tests/unit/notify/telegram.test.ts -t TC-5`

### TC-6: Telegram settings screen

- Covers: AC-1
- Precondition: App launched, mock API
- Steps: Fill token and chat ID, send test, screenshot
- Expected: Masked token, 'Sent' shown
- Command: `npx playwright test tests/e2e/telegram.spec.ts -g TC-6`
