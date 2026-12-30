# SOC-11: Phase 2: Multi-session browser with tabs and side-by-side panes

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-9](SOC-9.md)
- Spec: v1 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Not tried with real Facebook.** All tests use a local stand-in.
- **Personal profiles only.** Fanpages connect through the API and have no browser session, so they have no Open button.
- **Start page.** A tab opens the Facebook home page. A page is loaded when its tab is first shown, also after a restart.
- **Panes.** Panes fill up with the open tabs. Activating a hidden tab replaces the active pane. The toolbar controls the active pane.
- **Rules for pages.** Only http and https. New windows open in the same tab. Permission requests are refused, except fullscreen and writing to the clipboard.
- **Checkpoints.** Open on an account with a checkpoint now opens its tab, not the login window. Log in still opens the login window.
- **Account status.** Closing a tab checks the account. Deleting an account closes its tab.
- **Shortcut.** Cmd/Ctrl+1..9 works while the Browser page is shown.

## Description

Browser view under Accounts (tab 'Browser', and 'Open' button on each account). Each tab is a WebContentsView in the account's partition, labelled with avatar and name. Layout 1, 2 or 3 panes side by side, each pane showing a different tab. Switching tabs does not reload. Opening an already open account focuses its tab. Open tabs and layout are restored after restart. Ctrl/Cmd+1..9 switches tabs. Basic controls: back, forward, reload, address bar.

## Acceptance criteria

### AC-1

- **Given** two personal profiles
- **When** the user clicks 'Open' on each
- **Then** two tabs appear, each using its account's partition

### AC-2

- **Given** 3 open tabs
- **When** layout '3 panes' is chosen
- **Then** three panes are shown side by side, each with a different account

### AC-3

- **Given** tab A scrolled and with typed text
- **When** the user switches to B and back
- **Then** A shows the same URL and the page is not reloaded (no new did-finish-load)

### AC-4

- **Given** tab for account A is open
- **When** 'Open' on A is clicked again
- **Then** no new tab is created and A's tab is focused

### AC-5

- **Given** 2 tabs and 2-pane layout
- **When** the app restarts
- **Then** the same tabs, URLs and layout are restored

### AC-6

- **Given** 4 tabs open
- **When** Cmd/Ctrl+3 is pressed
- **Then** the third tab is active

## Test cases

### TC-1: Open tabs per account

- Covers: AC-1
- Precondition: 2 profiles, local fake site
- Steps: Open both, screenshot
- Expected: Two tabs with right partitions
- Command: `npx playwright test tests/e2e/browser.spec.ts -g TC-1`

### TC-2: Three panes side by side

- Covers: AC-2
- Precondition: 3 tabs
- Steps: Choose 3-pane layout, screenshot
- Expected: 3 panes visible
- Command: `npx playwright test tests/e2e/browser.spec.ts -g TC-2`

### TC-3: Switch keeps state

- Covers: AC-3
- Precondition: 2 tabs
- Steps: Count load events, switch away and back
- Expected: No extra load event
- Command: `npx playwright test tests/e2e/browser.spec.ts -g TC-3`

### TC-4: Reopen focuses existing tab

- Covers: AC-4
- Precondition: Tab A open
- Steps: Click Open on A again
- Expected: Tab count unchanged, A active
- Command: `npx playwright test tests/e2e/browser.spec.ts -g TC-4`

### TC-5: Tabs restored after restart

- Covers: AC-5
- Precondition: 2 tabs, 2 panes
- Steps: Relaunch, screenshot
- Expected: Same tabs, URLs, layout
- Command: `npx playwright test tests/e2e/browser.spec.ts -g TC-5`

### TC-6: Keyboard tab switch

- Covers: AC-6
- Precondition: 4 tabs
- Steps: Press Mod+3
- Expected: Tab 3 active
- Command: `npx playwright test tests/e2e/browser.spec.ts -g TC-6`
