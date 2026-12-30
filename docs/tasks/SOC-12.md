# SOC-12: Phase 2: Optional per-session proxy and user agent

- Status: Done
- Depends on: [SOC-11](SOC-11.md)
- Spec: v2 (draft)

## Implementation notes

- From SOC-3: secret names cannot contain `:`. Use `proxy.<accountId>` (the form SOC-35 expects) instead of `proxy:<accountId>`.
- Only for personal profiles. Settings are in their own dialog. If the proxy cannot be used, the profile stays offline instead of using the direct connection.

## Description

Per-account network settings for the account's browser partition (from SOC-9/SOC-11): an optional proxy and an optional custom user agent. This task also owns the default user agent for all account partitions.

Scope: the settings apply to everything that runs in the account's partition: personal-profile tabs, fanpage tabs, and login windows in that partition. Graph API calls from the main process (SOC-8, SOC-10, SOC-29) do not use the proxy and go direct. The Network tab shows this note for fanpage accounts.

UI: Accounts page > account edit dialog > "Network" tab. Fields: Proxy type (None / HTTP / HTTPS / SOCKS5), Host, Port, Username, Password, User agent (empty = default), plus the "Test proxy" and "Save" buttons.

Data: new columns on accounts (migration): proxy_type, proxy_host, proxy_port, proxy_username, user_agent. The password is stored in the secret store (SOC-3) under the key "proxy:<accountId>", never in SQLite.

Validation (pure function validateNetworkSettings, run before any write):
- type is one of none, http, https, socks5. When type is none, the other proxy fields are cleared on save.
- host is a valid hostname (RFC 1123, max 253 chars), IPv4, or IPv6 (brackets optional, stored without them). Field error: "Invalid host".
- port is an integer from 1 to 65535. Field error: "Port must be 1-65535".
- username and password go together. Field error on the empty one: "Username and password are both required".
- socks5 with a username or password is blocked, because Chromium cannot authenticate to SOCKS5. Field error: "SOCKS5 proxies with a username or password are not supported".
- user agent: max 512 chars, printable ASCII, no line breaks. Field error: "Invalid user agent".
On any error, nothing is written to the repository or the secret store.

Applying settings (session-config module in main):
- When a partition is created, and before any webContents in it loads a URL: await session.setProxy({ mode: 'fixed_servers', proxyRules: '<scheme>://<host>:<port>' }) with no 'direct://' fallback. With no proxy: await setProxy({ mode: 'direct' }). Then call session.setUserAgent(custom UA or default UA).
- Default UA = Electron's session.getUserAgent() with the ' Electron/x.y.z' and ' <AppName>/<version>' tokens removed (a plain Chrome UA). It is applied to every account partition that has no custom UA.
- Every webContents created in a proxied partition gets setWebRTCIPHandlingPolicy('disable_non_proxied_udp'). Without a proxy it gets 'default'.
- On save while the session is live (restored at startup or with open tabs): await setProxy (mode 'direct' when the proxy is removed), call session.closeAllConnections() and setUserAgent, and update the WebRTC policy of the partition's webContents. Only after that, reload every open tab of that account. If tabs are open, the Save button shows the notice "Open tabs for this account will reload".

Proxy auth: one app.on('login') handler. It only acts when authInfo.isProxy is true; other auth challenges keep Electron's default behavior. It maps the webContents to its account through the partition registry. It answers with the stored credentials once per challenge (keyed by webContents id + proxy host:port). If the same challenge comes again before a navigation succeeds, or if the password is missing (for example after a restore without secrets, SOC-35), it cancels with callback() and does not retry. Then the tab shows the banner "Proxy authentication failed" with a link to the Network tab, and a warning is logged. The attempt counter resets after a successful navigation.

Test proxy: it tests the values currently in the form, saved or not. If the password field was not changed, it uses the stored password. It creates a temporary non-persistent partition ("proxy-test-<random>"), applies the proxy, and runs net.request({ session }) to the echo URL. The request's 'login' event answers proxy auth once. The live session of the account is not touched. Default echo URL: https://api.ipify.org?format=json. The response must be JSON {"ip": "<IPv4 or IPv6>"}. Default timeout: 15000 ms. The ProxyTester takes { echoUrl, timeoutMs } as options. Test builds (NODE_ENV=test) can override them with the launch env vars SMM_PROXY_TEST_ECHO_URL and SMM_PROXY_TEST_TIMEOUT_MS, set by Playwright, not by the command. The result is shown next to the button: "External IP: <ip>", or one of these errors: "Proxy connection failed (<net error code>)", "Proxy authentication failed", "Timed out after <n> s", "Unexpected response from echo URL". The temporary partition is cleared afterwards.

## Workflow

Async apply-then-reload on settings change, plus a proxy auth challenge with a single attempt and a cancel branch.

```mermaid
flowchart TD
  S[User clicks Save in Network tab] --> V{validateNetworkSettings}
  V -- errors --> E[Show field errors, write nothing]
  V -- ok --> W[Write repo + secret store]
  W --> L{Partition live?}
  L -- no --> D[Done: applied at next session creation]
  L -- yes --> P[await setProxy fixed_servers or direct]
  P --> C[closeAllConnections, setUserAgent, WebRTC policy]
  C --> R[Reload open tabs of account]
  R --> A{Proxy asks for auth?}
  A -- no --> OK[Page loads via proxy]
  A -- yes, isProxy --> F{First challenge and password present?}
  F -- yes --> CR[Supply stored credentials] --> A2{Accepted?}
  A2 -- yes --> OK
  A2 -- no, challenged again --> X[Cancel, banner 'Proxy authentication failed']
  F -- no --> X
```

## Acceptance criteria

### AC-1

- **Given** account A has proxy socks5://127.0.0.1:1080 and account B has no proxy
- **When** the partitions of A and B are created
- **Then** A's session.setProxy resolves with { mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:1080' } (no 'direct://' in proxyRules) before any loadURL in A; B's setProxy is called with { mode: 'direct' }; webContents in A get WebRTC policy 'disable_non_proxied_udp' and webContents in B get 'default'

### AC-2

- **Given** account A has an HTTP proxy that requires basic auth, with a stored username and password
- **When** a tab in A opens a URL whose host is reachable only through that proxy
- **Then** the proxy receives the request with a Proxy-Authorization header equal to Basic base64(username:password), and the page loads with the proxy's content

### AC-3

- **Given** account A's proxy rejects the stored credentials, or A's proxy password is missing from the secret store
- **When** a tab in A loads a page
- **Then** the app's login handler supplies credentials at most once for that challenge (zero times if the password is missing), then cancels; the tab shows 'Proxy authentication failed' within 5 s and no further login callbacks are answered; auth challenges with isProxy=false are not answered by the app's handler

### AC-4

- **Given** account A has a proxy whose port has no listener
- **When** a tab in A loads a URL
- **Then** the load fails with a net error and the target server receives 0 requests (no direct connection)

### AC-5

- **Given** account A's partition is live with 2 open tabs
- **When** the user saves a new proxy, removes the proxy, or changes the user agent
- **Then** setProxy (mode 'direct' on removal) and setUserAgent have resolved before any of A's tabs reloads; both tabs reload exactly once; tabs of other accounts do not reload

### AC-6

- **Given** the Network tab of account A has unsaved, valid proxy values pointing to a working proxy
- **When** the user clicks 'Test proxy'
- **Then** the request runs in a temporary non-persistent partition, A's live session receives no setProxy call, and 'External IP: <ip>' is shown with the ip from the echo response

### AC-7

- **Given** a proxy that refuses connections, rejects auth (407), returns a non-JSON echo body, or never answers
- **When** the user clicks 'Test proxy'
- **Then** the matching error is shown: 'Proxy connection failed (<net error code>)', 'Proxy authentication failed', 'Unexpected response from echo URL', or 'Timed out after <n> s' once the timeout passes (15 s by default)

### AC-8

- **Given** account A has custom user agent 'TestUA/1.0' and account B has none
- **When** a page in each account reads navigator.userAgent and the server reads the User-Agent header
- **Then** A shows 'TestUA/1.0' in both; B shows the default UA, which matches /Chrome\/\d+/ and contains neither 'Electron' nor the app name

### AC-9

- **Given** the Network tab with host 'abc def', port '99999', or type socks5 with a username, or a username without a password
- **When** the user clicks Save
- **Then** the matching field error is shown ('Invalid host', 'Port must be 1-65535', 'SOCKS5 proxies with a username or password are not supported', 'Username and password are both required'), and neither the accounts repository nor the secret store is written

## Test cases

### TC-1: Proxy and WebRTC policy applied per session before load

- Covers: AC-1
- Precondition: Mocked Electron session and webContents; accounts A (socks5://127.0.0.1:1080) and B (no proxy)
- Steps: Create partitions for A and B through session-config, then create one webContents in each and call loadURL
- Expected: A: setProxy with fixed_servers and rules 'socks5://127.0.0.1:1080' (no 'direct://') resolved before loadURL; B: setProxy { mode: 'direct' }; WebRTC policy 'disable_non_proxied_udp' for A and 'default' for B
- Command: `npx vitest run tests/unit/browser/session-config.test.ts -t TC-1`

### TC-2: Proxy basic auth succeeds and traffic goes through the proxy

- Covers: AC-2
- Precondition: A local HTTP test proxy that requires basic auth user1/pass1, logs every request with its Proxy-Authorization header, and serves the host 'target.proxy-test' itself (that host does not resolve without the proxy); account A uses this proxy with user1/pass1
- Steps: Open a tab in A to http://target.proxy-test/ and wait for load
- Expected: The page shows the proxy-served marker text; the proxy log has the request for target.proxy-test with Proxy-Authorization 'Basic dXNlcjE6cGFzczE='
- Command: `npx playwright test tests/e2e/proxy.spec.ts -g TC-2`

### TC-3: Test proxy UI: success with unsaved values and timeout

- Covers: AC-6, AC-7
- Precondition: App launched with SMM_PROXY_TEST_ECHO_URL pointing to a local echo server that returns {"ip":"203.0.113.7"} and SMM_PROXY_TEST_TIMEOUT_MS=1000; a local forwarding proxy; a black-hole proxy that accepts TCP and never answers
- Steps: Open account A > Network tab, enter the working proxy without saving, click Test proxy, take a screenshot; enter the black-hole proxy, click Test proxy, wait, take a screenshot
- Expected: First: 'External IP: 203.0.113.7' is shown and A's saved settings are unchanged; second: 'Timed out after 1 s' is shown; screenshots saved to CTT_EVIDENCE_DIR (or a temp folder)
- Command: `npx playwright test tests/e2e/proxy.spec.ts -g TC-3`

### TC-4: Custom and default user agent

- Covers: AC-8
- Precondition: Accounts A (UA 'TestUA/1.0') and B (no UA); a local server that echoes the User-Agent header
- Steps: Open a tab in each account to the echo server, evaluate navigator.userAgent and read the echoed header
- Expected: A: both equal 'TestUA/1.0'; B: both match /Chrome\/\d+/ and contain neither 'Electron' nor the app name
- Command: `npx playwright test tests/e2e/proxy.spec.ts -g TC-4`

### TC-5: Invalid network settings rejected and nothing saved

- Covers: AC-9
- Precondition: validateNetworkSettings and the save service with spied accounts repository and secret store
- Steps: Save each input: host 'abc def'; port 99999; port 0; type socks5 with username 'u' and password 'p'; type http with username and no password. Then save a valid http proxy with credentials and a valid IPv6 host '[::1]'
- Expected: Each invalid input returns the matching field error and the repo update and secretStore.set have 0 calls; the valid inputs save (IPv6 stored as '::1', password only in the secret store under 'proxy:<accountId>')
- Command: `npx vitest run tests/unit/browser/session-config.test.ts -t TC-5`

### TC-6: Changing or removing settings on a live session

- Covers: AC-5
- Precondition: Mocked live session for A with 2 open tabs and 1 tab for B; setProxy mock resolves after a delay
- Steps: Save a new proxy for A; then remove the proxy; then change only the UA
- Expected: Each time, setProxy (mode 'direct' on removal), closeAllConnections and setUserAgent finish before reload; each of A's tabs reloads once per save; B's tab never reloads
- Command: `npx vitest run tests/unit/browser/session-config.test.ts -t TC-6`

### TC-7: Proxy down never falls back to direct

- Covers: AC-4
- Precondition: App launched with Chromium host-resolver-rules mapping 'leak.proxy-test' to a local server that counts requests; account A's proxy is 127.0.0.1 on a port with no listener
- Steps: Open a tab in A to http://leak.proxy-test/ and wait for the load to fail
- Expected: The tab reports a net error (e.g. ERR_PROXY_CONNECTION_FAILED) and the local server's request count is 0
- Command: `npx playwright test tests/e2e/proxy.spec.ts -g TC-7`

### TC-8: Proxy auth failure, missing password, and non-proxy auth

- Covers: AC-3
- Precondition: Login handler with a partition registry mock; account A with credentials; account C with a username but no password in the secret store
- Steps: Fire 'login' for A's webContents with isProxy=true twice for the same proxy; fire once for C; fire once with isProxy=false; then simulate a successful navigation for A and fire again
- Expected: A: first call answered with the credentials, second cancelled with callback() and a 'Proxy authentication failed' banner event; C: cancelled at once with the banner event; isProxy=false: not handled (no preventDefault); after the successful navigation A is answered again once
- Command: `npx vitest run tests/unit/browser/session-config.test.ts -t TC-8`

### TC-9: ProxyTester failure reasons and isolation

- Covers: AC-6, AC-7
- Precondition: ProxyTester with injected echoUrl and timeoutMs=200; local proxies: closed port, one that answers 407 to every request, one that returns 'hello' as the echo body, and a black hole
- Steps: Run the tester against each proxy; spy on the account's live session
- Expected: Results: 'Proxy connection failed (<net error code>)', 'Proxy authentication failed' after one credential attempt, 'Unexpected response from echo URL', 'Timed out after 0.2 s' within 1 s; each run uses a partition named 'proxy-test-*' without the 'persist:' prefix, and the live session gets 0 setProxy calls
- Command: `npx vitest run tests/unit/browser/session-config.test.ts -t TC-9`
