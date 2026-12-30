# SOC-8: Phase 1: Connect Facebook fanpages via Facebook Login (user's own Meta App)

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-7](SOC-7.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Not tried with real Facebook.** All tests use a local stand-in. The texts that detect a badly configured Meta app (`CONFIG_ERROR_TEXTS`) and Facebook accepting the embedded login window still need a check with a real Meta app.
- **Graph version.** The default is v26.0, in `src/shared/facebook/types.ts`.
- **Page tokens.** Tokens stay in the main process between the login and the page picker. The renderer only gets ids and names.
- **Error texts.** Tokens, codes and the App Secret are removed from Graph errors before they are shown or logged.
- **Test endpoints.** `SMM_TEST_FACEBOOK` replaces the Facebook URLs, but never in a packaged app.

## Description

Settings > Facebook has these fields: Meta App ID (settings table), App Secret (secret store, shown masked as the last 4 characters per SOC-3) and Graph API version. Graph API version is a setting `facebook.graphVersion`. Its default comes from one constant, DEFAULT_GRAPH_VERSION, in src/main/facebook/graph-config.ts. All Graph code (this task, SOC-10, SOC-29, SOC-37) builds URLs through getGraphConfig() and never hard-codes a version. Valid format is vNN.N. An invalid value shows a field error and is not saved. "Reset to default" restores the constant.

Setup checklist: a box in Settings > Facebook lists what the user's Meta app needs. (1) The Facebook Login product is added. (2) 'Client OAuth Login' is ON. (3) 'Embedded Browser OAuth Login' is ON. (4) https://www.facebook.com/connect/login_success.html is in 'Valid OAuth Redirect URIs'. (5) In Development mode, the user must be an admin of the app and of the pages. Each item links to the Meta docs (Facebook Login manual flow and Login settings), opened in the system browser with shell.openExternal.

Connect flow (main process, src/main/facebook/connect.ts):
1. 'Add fanpage' first checks that both App ID and App Secret are set. If either is missing, no window opens and a message links to Settings > Facebook.
2. A login BrowserWindow opens on its own persistent partition 'persist:fb-oauth'. It never uses an account's partition. The default button reuses that partition, so a logged-in user only approves. The 'Use a different Facebook account' option clears the partition's storage (cookies, cache, localStorage) before the window opens.
3. The OAuth dialog URL is {oauthDialogBase}/{version}/dialog/oauth. It has client_id, redirect_uri, response_type=code, a random 'state' (at least 128 bits, crypto.randomBytes) and scope=pages_show_list,pages_read_engagement,pages_manage_posts,business_management. business_management is needed because pages owned by a Business Portfolio are missing from /me/accounts without it.
4. The app watches will-redirect, will-navigate and did-navigate for URLs that start with the redirect URL, and handles them:
   - error=access_denied, or the user closes the window: result 'cancelled', and the UI shows 'Facebook login cancelled'.
   - The state does not match: result 'error' with 'Login response could not be verified (state mismatch)'. No token exchange happens.
   - A code is present: the flow continues.
   Config error detection: if the window loads a page that is not on the redirect URL and contains a known Facebook app config error, the app closes the window, returns 'config_error' and shows 'Your Meta app is not set up for this login' with a link to the checklist. Known errors are matched by URL (error_code param) or page text ('URL blocked', "Can't load URL", 'Feature unavailable', 'Invalid App ID'). The markers live in a constant list.
5. Exchange code to short-lived user token at GET /{version}/oauth/access_token (client_id, client_secret, redirect_uri, code). Then exchange it for a long-lived user token at GET /oauth/access_token with grant_type=fb_exchange_token.
6. With the long-lived user token, call GET /me/permissions and GET /me/accounts?fields=id,name,access_token,picture{url}&limit=100. Follow paging.next until it is absent, so every page is collected. Page tokens must come from /me/accounts called with the long-lived user token, because only those page tokens never expire.
7. Missing permissions: every requested scope whose status is not 'granted' (declined or absent) is listed in a warning on the picker.
8. If 0 pages come back, the app shows 'No pages found' plus a hint. The hint says to select the pages in the Facebook dialog (use 'Use a different Facebook account' or edit access), that Business Portfolio pages need business_management, and that the user must be an admin of the page. No account is created.
9. If the token exchange or any Graph call fails (network error, or Graph error JSON such as an invalid secret), the app shows the Graph error.message (or 'Network error: <reason>') and creates no account. The error is logged without tokens or the secret.
10. Picker: the user selects pages. Each selected page is upserted by (platform 'facebook', external_id = page id) with type 'fanpage' and status 'ok'. The page token goes to the secret store under key 'fb.page.<pageId>'. The avatar is downloaded to userData/avatars/<accountId>.jpg and its path is saved in avatar_path. If the download fails, the account is still saved with avatar_path null, and the UI shows the placeholder avatar.

Injectable endpoints: the Graph base URL (default https://graph.facebook.com), the OAuth dialog base (default https://www.facebook.com) and the redirect URL (default https://www.facebook.com/connect/login_success.html) come from one config object. Tests override it through the Electron launch env (e2e) or constructor args (unit), so tests use a local mock server and mock dialog page. Test titles start with 'TC-N:' so each -t/-g filter matches one test only.

## Workflow

OAuth across the app, Facebook and the user, with cancel, state, config-error, Graph-error, empty and missing-permission branches.

```mermaid
sequenceDiagram
  participant U as User
  participant A as App
  participant FB as Facebook
  U->>A: Add fanpage (optionally use a different Facebook account)
  alt App ID or App Secret missing
    A-->>U: Message with link to Settings > Facebook
  else configured
    A->>A: Clear persist:fb-oauth if different account chosen, generate random state
    A->>FB: Open OAuth dialog in login window (persist:fb-oauth)
    alt Facebook shows app config error page
      A-->>U: Meta app not set up + checklist link
    else user closes window or error=access_denied
      A-->>U: Facebook login cancelled
    else redirect with code
      A->>A: Verify state
      alt state mismatch
        A-->>U: Login response could not be verified
      else state ok
        A->>FB: Exchange code for short-lived token
        A->>FB: fb_exchange_token for long-lived user token
        A->>FB: GET /me/permissions
        A->>FB: GET /me/accounts (follow paging.next)
        alt any call fails
          A-->>U: Show Graph error message, no account
        else 0 pages
          A-->>U: No pages found + hint
        else pages found
          A-->>U: Page picker + warning for declined or missing scopes
          U->>A: Select pages
          A->>A: Upsert by page id, page tokens to secret store
          A->>FB: Download avatars (placeholder on failure)
        end
      end
    end
  end
```

## Acceptance criteria

### AC-1

- **Given** the Meta App ID or the App Secret is not saved
- **When** the user clicks 'Add fanpage'
- **Then** no login window opens and a message naming the missing field with a link to Settings > Facebook is shown

### AC-2

- **Given** Settings > Facebook is open
- **When** the page renders
- **Then** a setup checklist shows the 5 items (Facebook Login product, Client OAuth Login ON, Embedded Browser OAuth Login ON, login_success.html in Valid OAuth Redirect URIs, app/page admin in Development mode), each with a Meta docs link opened via shell.openExternal

### AC-3

- **Given** App ID and secret are set and the user approves on the OAuth dialog
- **When** /me/accounts returns pages across several paging.next responses
- **Then** the code is exchanged, then fb_exchange_token produces a long-lived user token, /me/accounts is called with that long-lived token and every page from all responses is listed in the picker; each selected page is saved once with platform facebook, type fanpage, status ok, its page token under secret key fb.page.<pageId> and an avatar file at avatar_path

### AC-4

- **Given** the login window is open
- **When** the user closes it or the redirect contains error=access_denied
- **Then** no account is created and 'Facebook login cancelled' is shown

### AC-5

- **Given** the OAuth dialog was opened with a random state
- **When** the redirect carries a code with a different or missing state
- **Then** no token exchange request is made, no account is created and 'Login response could not be verified (state mismatch)' is shown

### AC-6

- **Given** the user's Meta app is misconfigured
- **When** the login window loads a Facebook page matching a known config-error marker without ever reaching the redirect URL
- **Then** the login window closes and 'Your Meta app is not set up for this login' is shown with a link to the setup checklist

### AC-7

- **Given** page 123 is already connected with status token_expired
- **When** it is connected again
- **Then** exactly 1 account for page 123 exists, its secret holds the new token and its status is ok

### AC-8

- **Given** the app requested pages_show_list, pages_read_engagement, pages_manage_posts and business_management
- **When** /me/permissions shows any of them declined or absent
- **Then** the picker shows a warning listing every such scope name and no granted scope

### AC-9

- **Given** the user approved the dialog
- **When** /me/accounts returns 0 pages
- **Then** 'No pages found' is shown with a hint about selecting pages in the dialog, business_management for Business Portfolio pages and page admin role, and no account is created

### AC-10

- **Given** the user approved the dialog
- **When** the token exchange, /me/permissions or /me/accounts fails with a Graph error JSON or a network error
- **Then** the Graph error.message (or 'Network error: <reason>') is shown, no account is created and the log entry contains no token or secret

### AC-11

- **Given** pages were selected in the picker
- **When** an avatar download fails (HTTP error or network error)
- **Then** the account is still saved with status ok and avatar_path null and the Accounts list shows the placeholder avatar

### AC-12

- **Given** the user types an App Secret
- **When** it is saved
- **Then** it is stored in the secret store, the field shows only the masked form (last 4 chars), and the plain secret appears neither in the renderer DOM nor in the settings table

### AC-13

- **Given** the user starts a connection
- **When** the login window opens
- **Then** it uses partition persist:fb-oauth (never an account partition); with 'Use a different Facebook account' the partition storage is cleared before the window loads, otherwise it is kept

### AC-14

- **Given** Settings > Facebook Graph API version
- **When** it is empty, set to a valid value like v99.0, or set to an invalid value
- **Then** getGraphConfig() returns DEFAULT_GRAPH_VERSION when empty, the saved value when valid and all Graph/dialog URLs use it; an invalid value is rejected with a field error and not saved

## Test cases

### TC-1: Blocked without App ID

- Covers: AC-1
- Precondition: No Facebook settings saved
- Steps: Open Accounts, click Add fanpage, screenshot
- Expected: Message names App ID with link to Settings > Facebook; window count unchanged
- Command: `npx playwright test tests/e2e/facebook-connect.spec.ts -g TC-1:`

### TC-2: Connect two of 30 paginated pages

- Covers: AC-3
- Precondition: Mock OAuth dialog and Graph server; /me/accounts returns 25 pages with paging.next then 5 pages (30 total); all scopes granted
- Steps: Add fanpage, approve on mock dialog, wait for picker, screenshot, select 2 pages, confirm, screenshot Accounts
- Expected: Picker shows all 30 page names; mock received state equal to the one sent, a fb_exchange_token request and both /me/accounts requests with the long-lived token; 2 accounts with type fanpage and status ok; secret fb.page.<id> exists for each; avatar file exists at each avatar_path
- Command: `npx playwright test tests/e2e/facebook-connect.spec.ts -g TC-2:`

### TC-3: Access denied returns cancelled

- Covers: AC-4
- Precondition: Login window fake redirects to redirect URL with error=access_denied and correct state
- Steps: Run connect flow service
- Expected: Result cancelled; 0 accounts; no token request made
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-3:`

### TC-4: Window closed by user

- Covers: AC-4
- Precondition: Login window fake emits closed before any redirect
- Steps: Run connect flow
- Expected: Result cancelled; 0 accounts
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-4:`

### TC-5: Reconnect replaces token without duplicate, using long-lived token

- Covers: AC-7, AC-3
- Precondition: Page 123 saved with status token_expired and secret 'old'; mock returns page 123 with token 'new'
- Steps: Run connect flow and select page 123
- Expected: 1 account for page 123, secret 'new', status ok; mock saw grant_type=fb_exchange_token and /me/accounts called with the long-lived token
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-5:`

### TC-6: Declined and missing scopes listed

- Covers: AC-8
- Precondition: Mock /me/permissions: pages_manage_posts declined, business_management absent, others granted
- Steps: Run connect flow
- Expected: Missing list equals exactly [pages_manage_posts, business_management]
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-6:`

### TC-7: App secret masked

- Covers: AC-12
- Precondition: App launched with empty settings
- Steps: Enter secret 'abcd1234wxyz' in Settings > Facebook, save, reload page, screenshot
- Expected: Field shows masked form ending in 'wxyz'; page HTML does not contain 'abcd1234wxyz'; settings table has no row containing it; secret store holds it
- Command: `npx playwright test tests/e2e/facebook-connect.spec.ts -g TC-7:`

### TC-8: Blocked with App ID but no secret

- Covers: AC-1
- Precondition: App ID saved, no App Secret
- Steps: Click Add fanpage, screenshot
- Expected: Message names App Secret with Settings link; window count unchanged
- Command: `npx playwright test tests/e2e/facebook-connect.spec.ts -g TC-8:`

### TC-9: Cancelled message shown in UI

- Covers: AC-4
- Precondition: Mock dialog redirects with error=access_denied
- Steps: Click Add fanpage, wait for window to close, screenshot
- Expected: 'Facebook login cancelled' visible; account count unchanged
- Command: `npx playwright test tests/e2e/facebook-connect.spec.ts -g TC-9:`

### TC-10: Setup checklist with docs links

- Covers: AC-2
- Precondition: App launched
- Steps: Open Settings > Facebook, screenshot, click first docs link with shell.openExternal stubbed
- Expected: 5 checklist items visible; openExternal called with a developers.facebook.com URL; no new app window
- Command: `npx playwright test tests/e2e/facebook-connect.spec.ts -g TC-10:`

### TC-11: Meta app config error page detected

- Covers: AC-6
- Precondition: Mock dialog serves a page with text 'URL blocked' and never redirects
- Steps: Click Add fanpage, wait, screenshot
- Expected: Login window closed; 'Your Meta app is not set up for this login' with checklist link visible; no account created
- Command: `npx playwright test tests/e2e/facebook-connect.spec.ts -g TC-11:`

### TC-12: State mismatch rejected

- Covers: AC-5
- Precondition: Login window fake redirects with code=abc and state=wrong
- Steps: Run connect flow
- Expected: Result error with state mismatch message; mock received 0 token requests; 0 accounts
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-12:`

### TC-13: No pages found

- Covers: AC-9
- Precondition: Mock /me/accounts returns data []
- Steps: Click Add fanpage, approve on mock dialog, screenshot
- Expected: 'No pages found' and hint mentioning business_management visible; no picker; account count unchanged
- Command: `npx playwright test tests/e2e/facebook-connect.spec.ts -g TC-13:`

### TC-14: Graph error JSON on token exchange

- Covers: AC-10
- Precondition: Mock /oauth/access_token returns 400 {error:{message:'Error validating client secret.'}}
- Steps: Run connect flow
- Expected: Result error with message 'Error validating client secret.'; 0 accounts; captured log lines contain neither the secret nor any token
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-14:`

### TC-15: Network error on /me/accounts

- Covers: AC-10
- Precondition: Mock closes the connection on /me/accounts
- Steps: Run connect flow
- Expected: Result error starting with 'Network error:'; 0 accounts
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-15:`

### TC-16: Avatar download failure uses placeholder

- Covers: AC-11
- Precondition: Mock picture URL returns 404 for page 456
- Steps: Run connect flow and select page 456
- Expected: Account saved with status ok and avatar_path null; secret fb.page.456 exists
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-16:`

### TC-17: Login partition and different-account reset

- Covers: AC-13
- Precondition: Fake session factory records fromPartition and clearStorageData calls
- Steps: Run connect flow once with default option, once with differentAccount=true
- Expected: Both use partition 'persist:fb-oauth'; clearStorageData called 0 times in the first run and once before loadURL in the second
- Command: `npx vitest run tests/unit/facebook/connect.test.ts -t TC-17:`

### TC-18: Graph version setting and default

- Covers: AC-14
- Precondition: In-memory settings repo
- Steps: Read getGraphConfig() with empty setting; save v99.0 and build dialog and /me/accounts URLs; try to save 'latest'
- Expected: Default equals DEFAULT_GRAPH_VERSION; URLs contain /v99.0/; 'latest' rejected and stored value stays v99.0
- Command: `npx vitest run tests/unit/facebook/graph-config.test.ts -t TC-18:`
