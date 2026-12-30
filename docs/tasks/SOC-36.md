# SOC-36: Phase 7: Platform abstraction for social networks

- Status: Done
- Depends on: [SOC-10](SOC-10.md), [SOC-29](SOC-29.md)
- Spec: v7 (draft)

## Implementation notes

- Simplified: no adapter registry or lint boundary. Limits are in `src/shared/platforms/limits.ts`, and `src/main/index.ts` has one publisher for each platform. Requests, checks and error handling are shared in `src/main/platforms`.

## Description

Introduce a PlatformAdapter interface and a registry. Move all Facebook code behind it. Core code (scheduler, posts, health, media, assisted, reminders, notifications, renderer) talks only to the registry.

Dependencies: SOC-7, SOC-10, SOC-14, SOC-15, SOC-23, SOC-24, SOC-27, SOC-28, SOC-29, SOC-30, SOC-31, SOC-32, SOC-33. SOC-37 (Instagram) and SOC-38 (Threads) depend on this task.

Layout:
- src/shared/platforms/descriptor.ts: serializable descriptor types only (PlatformDescriptor, AccountTypeSpec, Capabilities, Limits, DataOnlyLimits, ImagePreset, VideoRuleSet, Severity, PublishMode). No imports from src/main. Used by src/shared/posts/validate.ts and the renderer.
- src/main/platforms/types.ts: PlatformAdapter interface, PublishResult, HealthResult, errors (UnknownPlatformError, DuplicatePlatformError, InvalidAdapterError). Re-exports and extends the shared descriptor types.
- src/main/platforms/registry.ts: createRegistry() returns a new empty Registry with register(), registerLimits(), resolve(platformId, accountType?), getPublishMode(platformId, accountType), getLimits(platformId, accountType), list(), listLimits(). getPublishMode returns 'api' | 'assisted' or throws UnknownPlatformError. The module also exports a default instance (registry) and its functions bound to it, which all core code uses, plus resetRegistryForTests(), which empties the default instance. The registry imports no platform folder.
- src/main/platforms/builtin.ts: exports registerBuiltins(target = default registry). It registers the Facebook adapter and the data-only Instagram and Threads limits with registerLimits(). In the app it is called only by src/main/index.ts (the main entry), once at app start before the scheduler, health service and IPC handlers start.
- src/main/platforms/facebook/**: Facebook adapter (Graph API client, error mapping, login, health, assisted composer selectors, limits.ts).
- src/main/platforms/instagram/limits.ts and src/main/platforms/threads/limits.ts: data only, no adapter in this task.

No side effects at import time:
- Modules under src/main/platforms/** and every core module they import (e.g. src/main/secrets, src/main/db, src/main/config, src/main/logging, src/main/browser, src/main/assisted guard) have no side effects at import. At import they must not access Electron's app, session, BrowserWindow, webContents, safeStorage or any other Electron API value, must not open the database and must not read the keychain. Electron values are read only inside functions that are called at run time (e.g. connect(), healthCheck(), attachSessionMonitor(), publish(), openAssisted()).
- registerBuiltins() itself also does none of these things; it only builds adapter objects and stores them.
- Imports of electron types (import type) are fine. A value import of 'electron' is allowed only if the module reads its members inside functions.

Registry in tests:
- A Vitest setup file tests/setup/platforms.ts is added to setupFiles in the Vitest config. Vitest runs it before each test file (test files stay isolated, isolate: true). It calls resetRegistryForTests(), then registerBuiltins(), then sets the validator descriptor source to the default registry (see Post validation).
- Order in setupFiles: the existing SOC-2 setup file (Node-ABI native binding) stays first, tests/setup/platforms.ts comes second. Both are in the same setupFiles list. The binding setup must run first because the builtins may import db modules.
- tsconfig.test.json adds tests/setup/** to include (next to tests/unit, tests/e2e/helpers and src), so npm run typecheck (tsc -b) and typed ESLint cover the setup files. No file under tests/ is outside a TypeScript project.
- So every test file starts with Facebook, Instagram and Threads registered. The regression files (health service, scheduler runtime, post validation, video rules, crop, Facebook publisher) need no setup code, only import-path edits.
- Tests that need an empty registry use createRegistry(). Tests that need a fresh builtin registry call createRegistry() and then registerBuiltins(thatRegistry). Tests that register the fake platform do it on the default instance inside their own file; it does not leak to other files.

Interface (per adapter):
- id (string), displayName.
- accountTypes: list of AccountTypeSpec. Each has type (e.g. 'fanpage', 'personal'), publishMode ('api' | 'assisted'), capabilities { text, link, image, multiImage, video } as booleans, and limits (type Limits, all fields required):
  - textMax: number.
  - imagePresets: ImagePreset[].
  - videoRules: map from postKind (e.g. 'video', 'reel') to a VideoRuleSet, so the SOC-24 postKind level is kept.
  - defaultVideoPostKind: the postKind used when a video is checked for this account type (facebook 'video').
  - videoSeverity: 'block' | 'warn'.
  - Post-shape fields: maxImages (number), minImages (number, minimum image count when the post has any image; used for carousels), maxVideos (number), allowMixedMedia (boolean), shapeSeverity ('block' | 'warn'), shapeLabel (string used in platform-specific shape messages, e.g. 'Facebook pages').
- connect(accountType, ctx): starts the connect flow (fanpage: Facebook Login from SOC-8; personal: partition and login window from SOC-9).
- healthCheck(account): Promise<HealthResult>. Polling check. Fanpage: token debug call. Personal: reads the c_user cookie in the account partition.
- attachSessionMonitor?(account, webContents, emit): Disposable. Event-based health. The Facebook adapter installs the /checkpoint/ navigation listener and c_user cookie listener from SOC-10 here. The health service calls it when a session for the account opens and persists every emitted HealthResult.
- publish?(target, ctx): Promise<PublishResult>. Required when any account type has publishMode 'api'.
- openAssisted?(target, ctx): opens composer, fills text, attaches media. Never clicks Post (SOC-15 guard stays). Required when any account type has publishMode 'assisted'.
- Adapters never write account health themselves. They return HealthResult / PublishResult; the health service and scheduler persist.

Data-only limits (DataOnlyLimits, used by registerLimits): imagePresets, videoRules, defaultVideoPostKind, videoSeverity. textMax and the post-shape fields are optional here; SOC-37/SOC-38 supply full Limits when they register adapters. Data-only entries are never post targets, so the validator never runs on them and they are not used for the no-target strictest limits or getTextLimit.

Facebook limit values (src/main/platforms/facebook/limits.ts):
- fanpage: textMax 63206; image presets and videoRules.video = former SOC-23/SOC-24 Facebook values unchanged; defaultVideoPostKind 'video'; videoSeverity 'block'; maxImages 10; minImages 1; maxVideos 1; allowMixedMedia false; shapeSeverity 'block'; shapeLabel 'Facebook pages'. Capabilities text, link, image, multiImage, video all true.
- personal: derived from fanpage (not stored twice) with videoSeverity 'warn' and shapeSeverity 'warn'; all other values equal to fanpage, including shapeLabel 'Facebook pages' (SOC-24 applies page rules downgraded to warnings for personal).
- Instagram 'business' data-only entry: square, portrait, landscape crop presets and videoRules.reel from SOC-23/SOC-24 unchanged; defaultVideoPostKind 'reel'; videoSeverity 'block'.
- Threads 'profile' data-only entry: portrait crop preset and videoRules.video from SOC-23/SOC-24 unchanged; defaultVideoPostKind 'video'; videoSeverity 'block'.

Result types:
- PublishResult = { kind: 'success', externalId, permalink | null } | { kind: 'retryable', code, message, retryAfterMs? } | { kind: 'auth', code, message } | { kind: 'failed', code, message }.
- HealthResult = { status: 'ok' | 'token_expired' | 'logged_out' | 'checkpoint', message? } | { status: 'unreachable', message }. 'unreachable' (network error) keeps the previous stored status.

Facebook error mapping: the adapter keeps the full SOC-29 mapping unchanged and only translates each case into a PublishResult kind. Messages and codes stay as in SOC-29.
- retryable: Graph codes 1, 2, 4, 17, 32, 613; HTTP 5xx; network errors before the request is sent (ENOTFOUND, EAI_AGAIN, ECONNREFUSED); timeouts during unpublished photo uploads or during resumable video start/transfer phases.
- auth: Graph code 190; missing page token in the keychain. Both set account health token_expired (done by the scheduler).
- failed: timeout after the final publish call (message 'Unknown result, check the page', never retried, to avoid double posts); empty post; mixed image and video media; missing media file; video check errors from SOC-24; any other Graph error (e.g. code 100).

Scheduler dispatch (SOC-27/SOC-28) by publishMode of the target account type from the registry, never by hard-coded account type and never by accounts.auth_mode:
- 'api': call adapter.publish(). success -> posted, store external id and permalink. retryable -> retry (see retryAfterMs below; until retries run out, then failed). auth -> account health token_expired, target failed, no retry. failed -> target failed with message, no retry. Every call writes one publish_attempts row with kind, code and message.
- retryAfterMs: when a retryable result has retryAfterMs, the delay before the next attempt is max(SOC-27 backoff delay for this attempt number, retryAfterMs). Without it, the SOC-27 backoff delay is used. Either way the attempt counts against the SOC-27 retry limit.
- 'assisted': target becomes 'due' and the SOC-31 reminder fires. publish() is never called.
- resolve() throws UnknownPlatformError for an unregistered platform id or account type (e.g. restored backup, removed adapter). The tick then: (1) writes one publish_attempts row with kind 'failed', code 'UNSUPPORTED_PLATFORM' and message 'Unsupported platform: <id>'; (2) sets the target status to 'failed' and stores the same message in the SOC-27 target error field, which SOC-33 shows as 'last error' and in View log; (3) does not retry; (4) continues with the other targets. <id> is the account platform id (e.g. 'gone'), or '<platform>/<type>' when the platform exists but the type does not (e.g. 'facebook/group').
- The tick resolves the platform before it moves the target to 'publishing', so this transition is scheduled -> failed (or due -> failed for overdue/retry targets). If the SOC-27 status table does not allow these transitions yet, this task adds them (only for this failure path) and adds a case to the SOC-27 status-machine test. publishing -> failed stays allowed as in SOC-27/SOC-28.

Other call sites that must use the registry publishMode (in scope; no branch on 'fanpage'/'personal' literals or on accounts.auth_mode):
- SOC-33 retryTarget: 'api' -> target 'scheduled'; 'assisted' -> target 'due'. Unsupported -> rejects with 'Unsupported platform: <id>', status unchanged.
- SOC-15 'Post assisted' button visibility: shown only for targets whose account type has publishMode 'assisted' in the renderer descriptors; never for 'api' targets or unsupported targets. The rule lives in an exported renderer helper canPostAssisted(target, descriptors).
- SOC-15 startup revert: every 'assisted' target still in 'publishing' is reverted as SOC-15 describes for personal targets today.
- SOC-28 crash recovery of targets left in 'publishing': 'api' targets get the SOC-28 handling for fanpage targets. Targets whose platform does not resolve go to 'failed' with the UNSUPPORTED_PLATFORM attempt row and message as above.
- SOC-31 due notifications: fire for targets whose publishMode is 'assisted'.
- SOC-32 Telegram: reminder messages for 'assisted' targets, failure messages for 'api' targets. An UNSUPPORTED_PLATFORM failure sends a failure message.
- A source check test asserts that src/** outside src/main/platforms/facebook/** contains no comparison with the literals 'fanpage' or 'personal' (===, !==, case) and no read of auth_mode except in the accounts service write and the migration.

Unsupported accounts outside the scheduler (rows whose platform/type does not resolve, e.g. from a backup restore):
- Health service (startup run, 6-hourly run, 'Check now', and attachSessionMonitor on web-contents-created): skips such accounts. Their stored health status is unchanged, the run records the failure note 'Unsupported platform: <id>' for that account and logs a warning, and the run continues with the other accounts. No session monitor is attached for them. One bad row never aborts a run.
- startAssisted rejects with Error 'Unsupported platform: <id>' and opens no window.
- accounts:list returns every row with a boolean supported field (true when resolve() succeeds). The Accounts page lists unsupported rows with an 'Unsupported platform' label; the only enabled action is Delete (Connect, Check now, Open session and Edit are disabled).
- The post editor target list only offers accounts whose platform/type is a registered adapter, so unsupported accounts are not offered.

Registry rules: register() throws DuplicatePlatformError for an adapter id that is already registered as an adapter. It throws InvalidAdapterError when an 'api' type has no publish() or an 'assisted' type has no openAssisted(). registerLimits(platformId, accountType, limits) stores data-only limits. When an adapter is registered with the same id later (SOC-37/SOC-38), the adapter limits replace the data-only entry; this is not a duplicate. resolve() only returns adapters; a data-only platform is not resolvable (UnknownPlatformError), so it cannot be a publish target. getLimits() returns adapter limits first, then data-only limits, else throws UnknownPlatformError.

Accounts table (SOC-7):
- A migration removes any SQL CHECK on accounts.platform and accounts.type (SQLite table rebuild, data and indexes kept). The CHECK on auth_mode (api|browser) stays.
- auth_mode is kept as a derived column for backward compatibility. The accounts service writes it on create from the registry: publishMode 'api' -> 'api', 'assisted' -> 'browser'. The same migration rewrites auth_mode for existing facebook rows from their type (fanpage -> api, personal -> browser). No code reads auth_mode for dispatch; dispatch uses only the registry publishMode.
- The accounts service validates platform and account type against the registry on create and throws UnknownPlatformError otherwise.
- In tests, the fake platform (id 'fake', account types 'feed' with publishMode 'api' and 'manual' with publishMode 'assisted') is registered only from test files; nothing under src/ knows it.

Post validation (src/shared/posts/validate.ts):
- Public API: the SOC-14 validator keeps its exact name, parameters (post and its selected targets) and return shape. Existing callers and the SOC-14 test file are unchanged.
- Descriptor source: validate.ts exports setDescriptorSource(fn), where fn returns the current PlatformDescriptor list (registered adapters only). Before setDescriptorSource is called, the source returns []. The main process sets it in src/main/index.ts to read the default registry (registry.list() mapped to descriptors), before IPC handlers start. The renderer sets it to the result of platforms:getCapabilities. The Vitest setup file sets it to the default registry. validate.ts never imports src/main.
- Empty descriptor list: each selected target gets the error 'Unsupported platform: <id>'; with no targets, no limit or capability rules run (only the platform-independent SOC-14 rules); getTextLimit returns null.
- Editor loading: the post editor does not render its form until platforms:getCapabilities has resolved and the descriptor source is set. While loading it shows 'Loading platforms…'. If the call fails it shows 'Could not load platforms' with a Retry button. So the editor never validates against an empty list caused by loading.
- Internal step, exported for tests: checkPostForTarget(post, descriptor, accountType) -> violations. The public validator calls it once per selected target and merges the results: each message text appears once, with the highest severity found (error over warning).
- A target whose platform/type is not in the descriptor list gives the error 'Unsupported platform: <id>'.
- No targets: the limit and capability rules run against the strictest limits of all registered adapter account types, and every violation is a warning (SOC-14: 'With no targets, the rules are warnings'). Strictest = smallest textMax, smallest maxImages, largest minImages, smallest maxVideos, allowMixedMedia false if any type has false, each capability false if any type has false. With only Facebook registered this equals the Facebook fanpage limits, so SOC-14 no-target results stay the same.
- Unchanged SOC-14 rules: the 'Add text, media or link' rule and the link rule keep their current logic, severity and texts. They do not depend on the platform.
- checkPostForTarget reads only capabilities and Limits fields; it contains no platform ids, no account type names and no numbers specific to a platform.
- Rules and exact messages (SOC-14 texts kept):
  - Capability rules (always error for a target): text present and capabilities.text false -> 'text not supported'; link present and capabilities.link false -> 'link not supported'; image present and capabilities.image false -> 'image not supported'; video present and capabilities.video false -> 'video not supported'.
  - When capabilities.video is false and the post has a video, only 'video not supported' is reported for video; the video-count and mixing rules are skipped for that post. When capabilities.image is false and the post has an image, only 'image not supported' is reported for images; the image-count, min-image and mixing rules are skipped.
  - text length > textMax -> 'text too long' (error).
  - Effective image max = maxImages, or 1 when capabilities.multiImage is false. image count > effective max -> 'Only one image per post' when it is 1, else 'Up to <max> images' (gives 'Up to 10 images' for Facebook).
  - image count > 0 and < minImages -> 'At least <minImages> images' (never fires for Facebook, minImages 1).
  - video count > maxVideos -> 'Only one video per post' when maxVideos is 1, else 'Up to <maxVideos> videos'.
  - images and video together and allowMixedMedia false -> 'Images and video cannot be mixed'.
  - The image, video-count and mixing rules have severity shapeSeverity: 'block' -> error, 'warn' -> warning (Facebook fanpage errors, personal warnings, as in SOC-14).
- Video length, size and format are not checked by the shared validator. They stay in checkVideo (src/main/media), which needs ffprobe metadata.
- Text counter in the editor: exported helper getTextLimit(targets) in validate.ts, using the same descriptor source. Targets whose platform/type is not in the descriptor list are ignored. It returns the smallest textMax of the remaining targets' account types; when no target remains (none selected or all unsupported), the smallest textMax of all registered adapter account types; when the descriptor list is empty, null. The editor shows 'n / <limit>' with the SOC-14 number format, so for Facebook 'n / 63,206'; when the limit is null it shows only 'n'. This replaces SOC-14's 'Facebook target selected -> n / 63,206'.
- The editor (SOC-14) runs the validator with descriptors from platforms:getCapabilities. The main process runs the same validator on save and schedule.

Video checks (src/main/media, SOC-24):
- Public API stays exactly as in SOC-24: checkVideo(media, target) -> { ok, violations }. The target carries platform and account type as in SOC-24. Existing callers and tests are unchanged.
- Internal step, exported for tests: lookupVideoRules(platform, accountType, postKind) -> { ruleSet, severity, shapeLabel } | null.
- checkVideo derives postKind from the registry: getLimits(target.platform, target.accountType).defaultVideoPostKind (facebook -> 'video', instagram -> 'reel', threads -> 'video'). If getLimits throws UnknownPlatformError, postKind falls back to 'video'. checkVideo catches UnknownPlatformError and never throws it.
- Legacy alias table inside the lookup: facebook account type 'page' means 'fanpage'. Both 'page' and 'fanpage' targets work.
- SOC-24 post-shape violations keep their exact texts, built from Limits: '<shapeLabel> allow only one video per post' when video count > maxVideos, and '<shapeLabel> cannot mix a video with photos in one post' when allowMixedMedia is false and the post mixes them. For Facebook this gives 'Facebook pages allow only one video per post' and 'Facebook pages cannot mix a video with photos in one post'. Rule violations use videoSeverity; shape violations use shapeSeverity.
- Fail-safe: when lookupVideoRules returns null (unknown platform, account type or postKind), checkVideo returns the SOC-24 fail-safe error with exact text 'No video rules for <platform>/<accountType>/<postKind>', using target.platform and target.accountType as passed by the caller and the derived postKind.
- checkVideo for instagram and threads targets returns the same results as before.

Limits ownership:
- The SOC-23 image preset config and SOC-24 video rule config files in core are removed. Their entries move without value changes into the platform limits.ts files listed above. builtin.ts registers the Instagram and Threads entries with registerLimits().
- Key mapping from the SOC-24 key (platform, accountType, postKind) to registry entries (platformId, accountType, videoRules[postKind]):
  - facebook/page/video -> facebook 'fanpage', videoRules.video, videoSeverity 'block'. The same rule set is used for facebook 'personal' with videoSeverity 'warn'.
  - instagram/business/reel -> instagram 'business', videoRules.reel.
  - threads/profile/video -> threads 'profile', videoRules.video.
- Crop presets and the video lookup read limits only through registry.getLimits()/listLimits().
- SMM_VIDEO_RULES_PATH (SOC-24 test override) still works: when set, the loader reads that JSON file (same shape and keys as the former video-rules.json, e.g. facebook/page/video) and maps its keys with the table above. Each key in the file replaces the registry rule set for that key only. An override for facebook/page/video also applies to facebook personal, which keeps videoSeverity 'warn'. When not set, the registry is the only source. The loader also accepts the path as an option argument (same code path) for tests.
- Override keys not in the mapping table (e.g. 'facebook/page/reel', 'tiktok/x/video') are ignored: the loader logs one warning per key, 'Ignored video rules override key: <key>', and still applies the valid keys.
- A missing file, a file that is not valid JSON, or a file whose top level is not an object of rule sets makes the loader throw VideoRulesOverrideError with message 'Invalid video rules override: <path>'. No rules from that file are applied. The override is test-only, so failing loudly is intended.

Renderer access: new IPC call platforms:getCapabilities returns { platforms, limits }. platforms = serializable descriptors (id, displayName, accountTypes with publishMode, capabilities, limits) for every registered adapter; only these are offered as post targets in the editor. limits = all limit entries (adapters and data-only) with platformId and accountType; the crop dialog (SOC-23) reads its presets from this list.

Lint boundary (ESLint, run by npm run lint; npm run lint lints src/ and tests/):
- All boundary rules are reported under one configured rule id (e.g. import/no-restricted-paths); the boundary tests assert this id.
- Platform folder = src/main/platforms/<name>/**. Files in a platform folder may be imported only by src/main/platforms/registry.ts, src/main/platforms/builtin.ts, files in the same <name> folder, and test files under tests/**.
- src/main/platforms/builtin.ts may be imported only by src/main/index.ts and files under tests/** (including tests/setup/platforms.ts).
- Core = every file under src/ outside the platform folders, registry.ts, types.ts and builtin.ts. Main-process core (src/main/**) may import src/main/platforms/registry.ts and src/main/platforms/types.ts only (plus builtin.ts from src/main/index.ts), plus src/shared/** and other core modules.
- A platform folder may import src/main/platforms/types.ts, src/shared/**, and main core modules (e.g. src/main/secrets, src/main/db, src/main/config with getGraphConfig, src/main/logging, src/main/browser, src/main/assisted guard). It may not import another platform folder, builtin.ts or registry.ts. Adapters return health results and do not import the health service.
- src/shared/** may not import anything from src/main/** or src/renderer/**.
- src/renderer/** may not import anything from src/main/**.
- tests/** files are exempt from the platform-folder and builtin.ts rules. Other lint rules still apply to tests.
- Boundary tests use ESLint lintText with file paths covered by tsconfig include globs, so typed parsing works. Every lintText result must have zero fatal messages and zero messages without a rule id (parse errors such as 'file not included in project'). Each allowed case has a control: a forbidden import linted from the same file path, which must report the boundary rule id. For tests/** paths, which have no boundary restriction, the zero-fatal check is the control.

Existing tests: the Facebook publisher, health service, scheduler runtime, post validation, video rules and crop test files keep their assertions. Only import-path edits are allowed in those files; the registry comes from the Vitest setup file. The SOC-14 validator signature, checkVideo(media, target) and all SOC-14/SOC-24 message texts stay unchanged so these files pass. The SOC-27 status-machine test only gains the new transition case if it was missing.

## Workflow

The scheduler branches by publish mode and by normalized result kind, with retry delay rules and an unknown-platform error path that writes an attempt row.

```mermaid
flowchart TD
  T[Tick: target is due to run] --> R{registry.resolve platform and account type}
  R -- UnknownPlatformError --> UA[Write publish_attempts row: failed, UNSUPPORTED_PLATFORM]
  UA --> U[Target failed, error 'Unsupported platform: id', no retry]
  R -- ok --> M{publishMode}
  M -- assisted --> D[Target due + SOC-31 reminder, publish never called]
  M -- api --> P[adapter.publish]
  P --> L[Write publish_attempts row]
  L --> K{result kind}
  K -- success --> S[Target posted, store externalId + permalink]
  K -- retryable --> B{retries left}
  B -- yes --> Q[Reschedule after max of SOC-27 backoff and retryAfterMs]
  B -- no --> F[Target failed]
  K -- auth --> A[Account token_expired, target failed, no retry]
  K -- failed --> F
  U --> N[Continue with next target]
  D --> N
  S --> N
  Q --> N
  A --> N
  F --> N
```

## Acceptance criteria

### AC-1

- **Given** the app registry after registerBuiltins() runs
- **When** 'facebook' is resolved
- **Then** the Facebook adapter is returned with account types 'fanpage' (publishMode 'api', videoSeverity 'block', shapeSeverity 'block') and 'personal' (publishMode 'assisted', videoSeverity 'warn', shapeSeverity 'warn'); both have textMax 63206, capabilities text, link, image, multiImage and video all true, maxImages 10, minImages 1, maxVideos 1, allowMixedMedia false, shapeLabel 'Facebook pages', defaultVideoPostKind 'video'; image presets deep-equal the former SOC-23 Facebook values, and videoRules.video for both types deep-equals the former SOC-24 facebook/page/video rules

### AC-2

- **Given** a registry from createRegistry()
- **When** an adapter with an existing adapter id is registered, an 'api' type without publish() or an 'assisted' type without openAssisted() is registered, or an unregistered platform, an unregistered account type, or a data-only platform is resolved
- **Then** register() throws DuplicatePlatformError or InvalidAdapterError, and resolve() and getPublishMode() throw UnknownPlatformError carrying the requested id

### AC-3

- **Given** a personal-profile target scheduled for now
- **When** the scheduler tick runs
- **Then** the target status becomes 'due', the SOC-31 reminder is created, and the Facebook adapter publish() is called 0 times

### AC-4

- **Given** an 'api' target whose adapter publish() returns success, retryable, auth or failed
- **When** the scheduler tick runs
- **Then** success sets 'posted' with externalId and permalink stored; retryable schedules a retry with SOC-27 backoff; auth sets the account health to token_expired and the target to 'failed' with no retry; failed sets 'failed' with the message and no retry; each call writes exactly one publish_attempts row with kind, code and message

### AC-5

- **Given** the Facebook adapter with a mocked Graph API and file system
- **When** publish() gets a success response; Graph codes 1, 2, 4, 17, 32, 613; HTTP 500; ENOTFOUND before send; a timeout during an unpublished photo upload; a timeout after the final publish call; code 190; a missing page token; code 100; an empty post; mixed image and video; a missing media file
- **Then** it returns success with id and permalink; retryable for each of 1/2/4/17/32/613/500/ENOTFOUND/upload timeout; failed with message 'Unknown result, check the page' for the post-final timeout; auth for 190 and for the missing token; failed for 100, empty post, mixed media and missing file

### AC-6

- **Given** Facebook accounts
- **When** fanpage healthCheck() runs with an invalid token, a network error occurs, or a personal session monitor sees navigation to /checkpoint/ or removal of the c_user cookie
- **Then** the results are token_expired, unreachable (stored status unchanged), checkpoint and logged_out, and the health service stores the non-unreachable results on the account

### AC-7

- **Given** a tick with one 'scheduled' target on an unregistered platform 'gone' and one valid fanpage target
- **When** the tick runs
- **Then** the 'gone' target goes scheduled -> failed without passing through 'publishing'; exactly one publish_attempts row is written for it with kind 'failed', code 'UNSUPPORTED_PLATFORM' and message 'Unsupported platform: gone'; the SOC-27 target error field holds 'Unsupported platform: gone' and SOC-33 shows it as last error; no retry is scheduled; the fanpage target is published in the same tick

### AC-8

- **Given** the database after migrations
- **When** an account row with platform 'fake' and type 'feed' is inserted directly, or the accounts service creates an account with an unregistered platform
- **Then** the direct insert succeeds (no SQL CHECK on platform or type), and the service rejects the create with UnknownPlatformError

### AC-9

- **Given** the running app
- **When** the renderer calls platforms:getCapabilities and the SOC-14 validator runs with those descriptors as its source
- **Then** the result is JSON-serializable; its platforms list contains every registered adapter with publishMode, capabilities and limits including the post-shape fields; its limits list also contains the instagram 'business' and threads 'profile' entries; for a personal target the validator returns warnings (not errors) for 11 images ('Up to 10 images') and image plus video ('Images and video cannot be mixed'), and for a fanpage target the same posts give errors with the same texts; video length is not checked by the validator

### AC-10

- **Given** a fake platform (id 'fake', type 'feed', textMax 100, capabilities text, link, image, multiImage true and video false, maxImages 2, minImages 1, maxVideos 0, allowMixedMedia false, shapeSeverity 'block', publishMode 'api') registered only from the test file
- **When** checkPostForTarget runs on: 101 characters of text; text plus one video; text plus one image and one video; text plus 3 images; text plus 2 images; and then a valid post is scheduled and the tick runs
- **Then** the violation lists are exactly ['text too long'], ['video not supported'], ['video not supported'], ['Up to 2 images'] and [], all as errors; the account is created with auth_mode 'api'; the valid post is published through fake publish() and ends 'posted'; and list() on a fresh builtin registry does not contain 'fake'

### AC-11

- **Given** the ESLint config and lintText with paths covered by tsconfig include globs
- **When** lint checks: a core file importing src/main/platforms/facebook; a core file other than src/main/index.ts importing builtin.ts; a renderer file importing src/main; a src/shared file importing src/main/platforms/types; a platform folder importing another platform folder; a core file importing registry.ts; src/main/index.ts importing builtin.ts; a Facebook adapter file importing src/main/secrets; a test file importing src/main/platforms/facebook; tests/setup/platforms.ts importing builtin.ts; a control forbidden import from each allowed src path; and the real codebase
- **Then** every lintText result has zero fatal messages and zero messages without a rule id; the first five and every control report an error with the configured boundary rule id; the five allowed imports report no boundary error; npm run lint on the real codebase (src and tests) exits 0

### AC-12

- **Given** the refactor is done and the Vitest setup file tests/setup/platforms.ts is in setupFiles
- **When** the existing Facebook publisher, health service, scheduler runtime, post validation, video rules and crop test files run
- **Then** all pass, and the only edits in those files are import paths (SOC-14 validator signature, checkVideo(media, target) and all SOC-14/SOC-24 message texts unchanged; no registry setup code added to them)

### AC-13

- **Given** the app registry after registerBuiltins() runs, with no Instagram or Threads adapter
- **When** getLimits() is read for instagram 'business' and threads 'profile', checkVideo(media, target) runs for an instagram business target, and the crop presets list is built
- **Then** the Instagram square, portrait and landscape presets and the Threads portrait preset deep-equal the former SOC-23 values; videoRules.reel (instagram) and videoRules.video (threads) deep-equal the former SOC-24 values; defaultVideoPostKind is 'reel' for instagram and 'video' for threads; checkVideo uses the reel rules and returns the same result as before the refactor; no UnknownPlatformError is thrown

### AC-14

- **Given** SMM_VIDEO_RULES_PATH (or the equivalent loader option) points to a JSON file in the former video-rules.json shape with a facebook/page/video entry
- **When** checkVideo(media, target) runs for facebook targets with account type 'page', 'fanpage' and 'personal', for an instagram target, without the override, and for a target on unknown platform 'gone' type 'x'; and lookupVideoRules is called for an unknown postKind
- **Then** the file rules replace the registry rules for 'page' and 'fanpage' alike, and for personal with severity 'warn'; keys not in the file use registry rules; without the override the registry rules are used; the unknown target returns exactly 'No video rules for gone/x/video' without throwing; lookupVideoRules('facebook','fanpage','story') returns null

### AC-15

- **Given** a database from before this task with facebook fanpage and personal accounts
- **When** the migration runs
- **Then** all rows and their ids are kept, fanpage rows have auth_mode 'api', personal rows have auth_mode 'browser', and the scheduler dispatches them by registry publishMode only

### AC-16

- **Given** one account on unregistered platform 'gone' and two valid Facebook accounts
- **When** a health run (startup, scheduled or 'Check now') runs, or a session opens for the 'gone' account
- **Then** the 'gone' account keeps its stored status and gets the failure note 'Unsupported platform: gone', both Facebook accounts are checked and stored, the run resolves without throwing, and no session monitor is attached for 'gone'

### AC-17

- **Given** an account on unregistered platform 'gone'
- **When** startAssisted is called for its target, accounts:list is called, and the Accounts page and post editor are opened
- **Then** startAssisted rejects with 'Unsupported platform: gone' and opens no window; accounts:list returns the row with supported false; the Accounts page shows the row with an 'Unsupported platform' label with only Delete enabled; the editor target list does not offer it

### AC-18

- **Given** the source of src/shared/posts/validate.ts and the video shape checks in src/main/media
- **When** a post with 2 videos or a video plus a photo is checked with checkVideo for a facebook fanpage and a personal target
- **Then** fanpage returns errors 'Facebook pages allow only one video per post' and 'Facebook pages cannot mix a video with photos in one post', personal returns the same texts as warnings, and validate.ts contains no 'facebook', 'fanpage', 'personal' string literals and no literal 10 or 63206

### AC-19

- **Given** the SOC-14 validator with the default builtin registry as descriptor source
- **When** it runs with no targets, with a fanpage plus a personal target, with a target on unregistered platform 'gone', on an empty post, and on a post with an invalid link; and getTextLimit runs with no targets, with a fanpage target, with the fake 'feed' (textMax 100) plus a fanpage target, and with only a 'gone' target
- **Then** with no targets the Facebook limits apply and every violation is a warning (11 images -> warning 'Up to 10 images'); with fanpage plus personal a message reported by both appears once as an error; 'gone' gives error 'Unsupported platform: gone'; the empty post and invalid link give the SOC-14 'Add text, media or link' and link messages unchanged; getTextLimit returns 63206, 63206, 100, and for only 'gone' the smallest textMax of all registered adapters

### AC-20

- **Given** the Vitest setup file and registry module
- **When** a test file starts, a test calls createRegistry(), a test calls createRegistry() then registerBuiltins() on it, and a test file registers 'fake' on the default instance
- **Then** the default registry already lists 'facebook' and has instagram and threads limits; createRegistry() lists nothing; the fresh builtin registry lists only 'facebook'; and another test file run afterwards in the same vitest run does not see 'fake'

### AC-21

- **Given** the Vitest config and tsconfig.test.json
- **When** they are read and npm run typecheck runs
- **Then** setupFiles lists the SOC-2 native binding setup file first and tests/setup/platforms.ts second; tsconfig.test.json include contains tests/setup/**; npm run typecheck exits 0 and type-checks tests/setup/platforms.ts

### AC-22

- **Given** a Node process where 'electron' is mocked so that reading any member throws, and spies on the database open function and the keychain read function
- **When** src/main/platforms/builtin.ts is imported and registerBuiltins(createRegistry()) is called
- **Then** the import and the call complete without throwing, the electron mock is never read, and the database open and keychain read spies are called 0 times

### AC-23

- **Given** the fake platform with type 'feed' (publishMode 'api') and type 'manual' (publishMode 'assisted'), plus Facebook fanpage and personal accounts
- **When** SOC-33 retryTarget, SOC-15 startup revert, SOC-28 crash recovery, SOC-31 due notifications, SOC-32 Telegram and the renderer helper canPostAssisted run for targets of each type and for a 'gone' target
- **Then** retryTarget sets 'feed' and fanpage to 'scheduled', 'manual' and personal to 'due', and rejects 'gone' with 'Unsupported platform: gone' leaving its status unchanged; startup revert reverts 'manual' and personal targets left in 'publishing'; crash recovery applies the SOC-28 api handling to 'feed' and fanpage targets and fails 'gone' with code UNSUPPORTED_PLATFORM; due notifications fire for 'manual' and personal only; Telegram sends reminders for 'manual'/personal and failure messages for 'feed'/fanpage and for the 'gone' failure; canPostAssisted is true only for 'manual' and personal; and no file under src/ outside src/main/platforms/facebook compares with 'fanpage'/'personal' literals or reads auth_mode outside the accounts service write and the migration

### AC-24

- **Given** an 'api' target whose publish() returns retryable with retryAfterMs
- **When** retryAfterMs is larger than the SOC-27 backoff for that attempt, smaller than it, or absent
- **Then** the next attempt time is now + retryAfterMs, now + backoff, and now + backoff respectively; each counts as one retry against the SOC-27 limit

### AC-25

- **Given** the validator with the descriptor source not set or returning [], and the editor whose platforms:getCapabilities call is delayed or fails
- **When** the validator and getTextLimit run, and the editor opens
- **Then** with no targets no limit or capability rules are reported (the 'Add text, media or link' rule still runs); a fanpage target gives error 'Unsupported platform: facebook'; getTextLimit returns null and the counter would show only 'n'; the editor shows 'Loading platforms…' and no form until capabilities resolve, then shows the form with '0 / 63,206'; on failure it shows 'Could not load platforms' with a Retry button that loads the form on success

### AC-26

- **Given** a video rules override file
- **When** it contains valid key facebook/page/video plus unknown keys 'facebook/page/reel' and 'tiktok/x/video', or the file is missing, not valid JSON, or a JSON array
- **Then** for the first file the facebook/page/video override applies, the two unknown keys are ignored and one warning 'Ignored video rules override key: <key>' is logged for each; for the other three the loader throws VideoRulesOverrideError 'Invalid video rules override: <path>' and no override rules are applied

## Test cases

### TC-1: Registry resolves Facebook with concrete values

- Covers: AC-1
- Precondition: Default registry from the setup file; frozen fixture of the former SOC-23/SOC-24 Facebook config values
- Steps: Resolve 'facebook'; read account types, capabilities and limits
- Expected: fanpage=api/block/block, personal=assisted/warn/warn; textMax 63206; all five capabilities true; maxImages 10, minImages 1, maxVideos 1, allowMixedMedia false, shapeLabel 'Facebook pages', defaultVideoPostKind 'video'; image presets and videoRules.video for both types deep-equal the fixture
- Command: `npx vitest run tests/unit/platforms/registry.test.ts -t TC-1`

### TC-2: Registry rejects duplicate and invalid adapters

- Covers: AC-2
- Precondition: Empty registry from createRegistry()
- Steps: Register adapter 'x' twice; register an api type without publish; register an assisted type without openAssisted; registerLimits for 'y' then register adapter 'y'
- Expected: DuplicatePlatformError, then InvalidAdapterError twice; adapter 'y' registers without error and its limits replace the data-only entry
- Command: `npx vitest run tests/unit/platforms/registry.test.ts -t TC-2`

### TC-3: Resolve unknown platform, account type or data-only platform

- Covers: AC-2
- Precondition: Default registry from the setup file
- Steps: resolve('gone'); resolve facebook with account type 'group'; resolve('instagram'); getPublishMode('gone','x'); getPublishMode('facebook','fanpage')
- Expected: UnknownPlatformError with id 'gone'; UnknownPlatformError for 'facebook/group'; UnknownPlatformError for 'instagram'; getPublishMode throws UnknownPlatformError for 'gone' and returns 'api' for fanpage
- Command: `npx vitest run tests/unit/platforms/registry.test.ts -t TC-3`

### TC-4: Personal target goes due, never auto-published

- Covers: AC-3
- Precondition: Personal-profile target scheduled now; spy on Facebook publish(); fake clock
- Steps: Run one tick
- Expected: Status 'due'; reminder created; publish spy called 0 times
- Command: `npx vitest run tests/unit/platforms/dispatch.test.ts -t TC-4`

### TC-5: Fake platform success end to end

- Covers: AC-4, AC-10
- Precondition: Fake adapter (type 'feed') registered on the default registry in the test file; fake clock
- Steps: Create fake account via accounts service; create valid post; schedule; tick
- Expected: Account auth_mode 'api'; fake publish called once; status 'posted'; externalId and permalink stored; one publish_attempts row kind 'success'
- Command: `npx vitest run tests/unit/platforms/fake-platform.test.ts -t TC-5`

### TC-6: Fake platform validation reads limits only, exact violation lists

- Covers: AC-10
- Precondition: Fake adapter textMax 100, capabilities text/link/image/multiImage true and video false, maxImages 2, minImages 1, maxVideos 0, allowMixedMedia false, shapeSeverity 'block'
- Steps: checkPostForTarget with: 101 characters; text plus 1 video; text plus 1 image and 1 video; text plus 3 images; text plus 2 images. Then createRegistry() plus registerBuiltins() and call list()
- Expected: Exact lists: ['text too long'], ['video not supported'], ['video not supported'], ['Up to 2 images'], []; all severity error; fresh list has no 'fake'
- Command: `npx vitest run tests/unit/platforms/fake-platform.test.ts -t TC-6`

### TC-7: Fake retryable error then success

- Covers: AC-4
- Precondition: Fake publish returns retryable (no retryAfterMs) first, then success; fake clock
- Steps: Tick; advance by SOC-27 first backoff; tick
- Expected: After first tick retry is scheduled at backoff time and one attempt row kind 'retryable'; after second tick status 'posted' and 2 attempt rows
- Command: `npx vitest run tests/unit/platforms/fake-platform.test.ts -t TC-7`

### TC-8: Fake auth error

- Covers: AC-4
- Precondition: Fake publish returns auth
- Steps: Tick; advance clock 24 h; tick
- Expected: Account health token_expired; target 'failed'; no retry scheduled; publish called once; 1 attempt row kind 'auth'
- Command: `npx vitest run tests/unit/platforms/fake-platform.test.ts -t TC-8`

### TC-9: Fake permanent failure

- Covers: AC-4
- Precondition: Fake publish returns failed with message 'bad media'
- Steps: Tick
- Expected: Target 'failed' with error 'bad media'; no retry; 1 attempt row kind 'failed'
- Command: `npx vitest run tests/unit/platforms/fake-platform.test.ts -t TC-9`

### TC-10: Facebook adapter full SOC-29 error mapping

- Covers: AC-5
- Precondition: Mocked Graph API, keychain and file system
- Steps: Call publish() with: success response; Graph codes 1, 2, 4, 17, 32, 613; HTTP 500; ENOTFOUND before send; timeout during unpublished photo upload; timeout after final publish call; code 190; no page token in keychain; code 100; empty post; image plus video; missing media file
- Expected: success with id and permalink; retryable x9; failed 'Unknown result, check the page'; auth x2; failed x4
- Command: `npx vitest run tests/unit/platforms/facebook-adapter.test.ts -t TC-10`

### TC-11: Facebook health check and session monitor

- Covers: AC-6
- Precondition: Fanpage with mocked invalid token; personal account with fake webContents and cookie store
- Steps: Run fanpage healthCheck; run it with network error; emit navigation to /checkpoint/; remove c_user cookie
- Expected: token_expired stored; unreachable leaves stored status unchanged; checkpoint stored; logged_out stored
- Command: `npx vitest run tests/unit/platforms/facebook-health.test.ts -t TC-11`

### TC-12: Unsupported platform fails the target with an attempt row and does not stop the tick

- Covers: AC-7
- Precondition: Account row with platform 'gone' (as from a restored backup) and a fanpage account, both with 'scheduled' targets due now; mocked Graph API success; spy on status transitions
- Steps: Run one tick; read the 'gone' target, its publish_attempts rows and status transitions; read the SOC-33 last error for it; advance the clock past the max SOC-27 backoff and tick again
- Expected: 'gone' target transitions scheduled -> failed only (never 'publishing'); exactly one attempt row kind 'failed', code 'UNSUPPORTED_PLATFORM', message 'Unsupported platform: gone'; target error field and SOC-33 last error equal 'Unsupported platform: gone'; no retry on the second tick (still 1 row); fanpage target 'posted' in the first tick
- Command: `npx vitest run tests/unit/platforms/dispatch.test.ts -t TC-12`

### TC-13: Platform and type columns validated in app, not SQL

- Covers: AC-8
- Precondition: Fresh migrated database
- Steps: Insert account with platform 'fake', type 'feed' via SQL; call accounts service create with platform 'fake' without registration
- Expected: SQL insert succeeds; service throws UnknownPlatformError
- Command: `npx vitest run tests/unit/platforms/platform-column.test.ts -t TC-13`

### TC-14: Capabilities IPC and personal warnings

- Covers: AC-9
- Precondition: IPC handler with the default registry from the setup file
- Steps: Invoke platforms:getCapabilities; JSON round-trip the result; check platforms and limits lists; setDescriptorSource to the round-tripped platforms; run the SOC-14 validator for a personal target and for a fanpage target with: text plus 11 images; text plus 1 image and 1 video
- Expected: Round-trip equals original; platforms has only facebook with post-shape fields present; limits has facebook fanpage/personal, instagram business and threads profile entries; personal: warnings only ('Up to 10 images'; 'Images and video cannot be mixed'); fanpage: errors with the same texts; no video length message from the validator
- Command: `npx vitest run tests/unit/platforms/capabilities-ipc.test.ts -t TC-14`

### TC-15: Lint blocks forbidden imports with the boundary rule id

- Covers: AC-11
- Precondition: ESLint API with project config; all file paths are covered by tsconfig include globs
- Steps: lintText of: src/main/scheduler/x.ts importing src/main/platforms/facebook/client; src/main/scheduler/y.ts importing src/main/platforms/builtin; src/renderer/x.ts importing src/main/platforms/registry; src/shared/posts/x.ts importing src/main/platforms/types; src/main/platforms/instagram/x.ts importing src/main/platforms/facebook/client
- Expected: Each result has zero fatal messages and zero messages without a rule id; each reports at least one error whose ruleId equals the configured boundary rule id
- Command: `npx vitest run tests/unit/platforms/boundaries.test.ts -t TC-15`

### TC-16: Lint allows registry, entry, adapter-core and test imports, with controls

- Covers: AC-11
- Precondition: ESLint API with project config; all file paths are covered by tsconfig include globs
- Steps: lintText of allowed cases: src/main/posts/x.ts importing src/main/platforms/registry, src/main/platforms/types and src/shared/platforms/descriptor; src/renderer/x.ts importing src/shared/platforms/descriptor; src/main/index.ts importing src/main/platforms/builtin; src/main/platforms/facebook/x.ts importing src/main/secrets and src/main/db; tests/unit/platforms/x.test.ts importing src/main/platforms/facebook/client and src/main/platforms/builtin; tests/setup/platforms.ts importing src/main/platforms/builtin. Controls from the same src paths: src/main/posts/x.ts importing src/main/platforms/facebook/client; src/renderer/x.ts importing src/main/platforms/types; src/main/index.ts importing src/main/platforms/facebook/client; src/main/platforms/facebook/x.ts importing src/main/platforms/registry
- Expected: Every result (allowed and control) has zero fatal messages and zero messages without a rule id; allowed cases have no message with the boundary rule id; each control reports an error with the boundary rule id
- Command: `npx vitest run tests/unit/platforms/boundaries.test.ts -t TC-16`

### TC-17: Real codebase passes lint

- Covers: AC-11
- Precondition: Refactor done, including the moved Facebook tests and tests/setup/platforms.ts
- Steps: Run npm run lint (lints src and tests)
- Expected: Exit code 0
- Command: `npm run lint`

### TC-18: Facebook publisher regression

- Covers: AC-12
- Precondition: Refactor done; only import paths edited in the file
- Steps: Run the whole file
- Expected: All tests pass
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts`

### TC-19: Health service regression

- Covers: AC-12
- Precondition: Refactor done; only import paths edited in the file
- Steps: Run the whole file
- Expected: All tests pass
- Command: `npx vitest run tests/unit/health/health-service.test.ts`

### TC-20: Scheduler runtime regression

- Covers: AC-12
- Precondition: Refactor done; only import paths edited in the file
- Steps: Run the whole file
- Expected: All tests pass
- Command: `npx vitest run tests/unit/scheduler/runtime.test.ts`

### TC-21: Post validation regression

- Covers: AC-12
- Precondition: Refactor done; only import paths edited in the file; registry and descriptor source come from the setup file
- Steps: Run the whole file with the SOC-14 validator signature (texts 'Up to 10 images', 'Only one video per post', 'Images and video cannot be mixed', 'Add text, media or link', link rule; fanpage errors, personal warnings; no targets gives warnings)
- Expected: All tests pass
- Command: `npx vitest run tests/unit/posts/post-validation.test.ts`

### TC-22: Video rules regression

- Covers: AC-12, AC-14
- Precondition: Refactor done; only import paths edited in the file
- Steps: Run the whole file, including checkVideo(media, target), the SMM_VIDEO_RULES_PATH override, the 'No video rules for ...' fail-safe, the Facebook post-shape messages and Instagram/Threads cases
- Expected: All tests pass
- Command: `npx vitest run tests/unit/media/video-rules.test.ts`

### TC-23: Crop presets regression

- Covers: AC-12, AC-13
- Precondition: Refactor done; only import paths edited in the file
- Steps: Run the whole file
- Expected: All tests pass
- Command: `npx vitest run tests/unit/media/crop.test.ts`

### TC-24: Instagram and Threads limits available without adapters

- Covers: AC-13
- Precondition: Default registry from the setup file; frozen fixture of the former SOC-23/SOC-24 Instagram and Threads values and the pre-refactor checkVideo result
- Steps: getLimits('instagram','business') and getLimits('threads','profile'); build crop preset list; lookupVideoRules('instagram','business','reel'); checkVideo(media over the reel length limit, target { platform 'instagram', accountType 'business' })
- Expected: Presets and videoRules.reel / videoRules.video deep-equal the fixture; defaultVideoPostKind 'reel' and 'video'; crop list contains Instagram square, portrait, landscape and Threads portrait; lookup returns the reel rule set; checkVideo deep-equals the fixture result; no UnknownPlatformError
- Command: `npx vitest run tests/unit/platforms/registry.test.ts -t TC-24`

### TC-25: Video rules path override, legacy alias and fail-safe

- Covers: AC-14
- Precondition: Temp JSON file in the former video-rules.json shape with only facebook/page/video max length 10 s; loader given that path as the override option (same code path as SMM_VIDEO_RULES_PATH)
- Steps: With override: checkVideo(20 s video, target) for facebook 'page', facebook 'fanpage', facebook 'personal', and instagram 'business' with a video within registry limits; without override: checkVideo(20 s video, facebook 'fanpage'); then checkVideo(video, { platform 'gone', accountType 'x' }); lookupVideoRules('facebook','fanpage','story')
- Expected: With override: length error for page and fanpage, length warning (not error) for personal, instagram ok; without override: no length error; unknown target returns exactly 'No video rules for gone/x/video' and does not throw; lookup returns null
- Command: `npx vitest run tests/unit/platforms/registry.test.ts -t TC-25`

### TC-26: Accounts migration keeps rows and syncs auth_mode

- Covers: AC-15
- Precondition: Database at the pre-task schema version with one fanpage row (auth_mode 'api') and one personal row with a wrong auth_mode 'api'
- Steps: Run migrations; read rows; insert row with type 'feed'; run one tick with a due target for each facebook row
- Expected: Both rows kept with same ids; fanpage auth_mode 'api', personal auth_mode 'browser'; 'feed' insert succeeds; fanpage target published via publish(), personal target 'due' with publish not called for it
- Command: `npx vitest run tests/unit/platforms/platform-column.test.ts -t TC-26`

### TC-27: Health run skips unsupported account and continues

- Covers: AC-16
- Precondition: Accounts: 'gone' (stored status ok), a fanpage with mocked invalid token, a personal account with no c_user cookie; default registry from the setup file
- Steps: Run the startup health run; run 'Check now' for all; simulate web-contents-created for the 'gone' account partition
- Expected: Run resolves without throwing; 'gone' status still ok with failure note 'Unsupported platform: gone'; fanpage stored token_expired; personal stored logged_out; no monitor attached for 'gone'
- Command: `npx vitest run tests/unit/platforms/unsupported-accounts.test.ts -t TC-27`

### TC-28: startAssisted and accounts:list for unsupported account

- Covers: AC-17
- Precondition: Account 'gone' with a due target; window factory spy
- Steps: Call startAssisted for the target; call accounts:list
- Expected: startAssisted rejects with 'Unsupported platform: gone'; window factory called 0 times; list row for 'gone' has supported false, Facebook rows supported true
- Command: `npx vitest run tests/unit/platforms/unsupported-accounts.test.ts -t TC-28`

### TC-29: Accounts page and editor with unsupported account

- Covers: AC-17
- Precondition: App started with a seeded database containing a 'gone' account and a fanpage account
- Steps: Open Accounts page; screenshot; check actions of the 'gone' row; open the post editor target list; screenshot; delete the 'gone' row
- Expected: 'gone' row shows 'Unsupported platform' label; only Delete is enabled; editor target list shows the fanpage and not 'gone'; Delete removes the row; screenshots saved to CTT_EVIDENCE_DIR (temp folder when not set)
- Command: `npx playwright test tests/e2e/unsupported-platform.spec.ts -g TC-29`

### TC-30: Facebook post-shape messages come from limits

- Covers: AC-18
- Precondition: Default registry from the setup file
- Steps: checkVideo for a post with 2 videos and for a video plus a photo, with targets facebook 'fanpage' and 'personal'; read the source of src/shared/posts/validate.ts
- Expected: fanpage: errors 'Facebook pages allow only one video per post' and 'Facebook pages cannot mix a video with photos in one post'; personal: same texts as warnings; validate.ts has no 'facebook', 'fanpage' or 'personal' literals and no literal 10 or 63206
- Command: `npx vitest run tests/unit/platforms/shape-limits.test.ts -t TC-30`

### TC-31: Validator targets: none, merged, unsupported, unchanged SOC-14 rules

- Covers: AC-19
- Precondition: Default registry from the setup file as descriptor source
- Steps: Run the SOC-14 validator: no targets with text plus 11 images; fanpage plus personal targets with text plus 11 images; target on platform 'gone'; empty post with a fanpage target; post with an invalid link and a fanpage target
- Expected: No targets: exactly one warning 'Up to 10 images'; fanpage plus personal: 'Up to 10 images' once, as error; 'gone': error 'Unsupported platform: gone'; empty post: SOC-14 'Add text, media or link' message with SOC-14 severity; invalid link: SOC-14 link message unchanged
- Command: `npx vitest run tests/unit/platforms/validator-targets.test.ts -t TC-31`

### TC-32: Text counter limit from targets

- Covers: AC-19
- Precondition: Default registry from the setup file; fake 'feed' adapter (textMax 100) registered in the test file
- Steps: getTextLimit([]) before registering fake; getTextLimit([fanpage]); getTextLimit([gone target]); register fake; getTextLimit([fake feed, fanpage]); getTextLimit([]); getTextLimit([gone target, fanpage])
- Expected: 63206; 63206; 63206; 100; 100 (smallest of all registered adapters); 63206 ('gone' ignored)
- Command: `npx vitest run tests/unit/platforms/validator-targets.test.ts -t TC-32`

### TC-33: Editor counter shows the target limit

- Covers: AC-19
- Precondition: App started with a seeded fanpage account
- Steps: Open the post editor; type 5 characters with no target; select the fanpage target; screenshot
- Expected: Counter shows '5 / 63,206' with no target and with the fanpage target; screenshot saved to CTT_EVIDENCE_DIR (temp folder when not set)
- Command: `npx playwright test tests/e2e/unsupported-platform.spec.ts -g TC-33`

### TC-34: Vitest setup provides builtins, isolated per file

- Covers: AC-20
- Precondition: tests/setup/platforms.ts in Vitest setupFiles; fake-platform.test.ts registers 'fake' on the default registry
- Steps: In registry.test.ts: read default list() and listLimits(); createRegistry().list(); createRegistry() plus registerBuiltins() then list(); assert default list() has no 'fake'
- Expected: Default list is ['facebook'] and limits include instagram business and threads profile; empty registry list is []; fresh builtin list is ['facebook']; no 'fake' in this file even when fake-platform.test.ts runs in the same vitest run
- Command: `npx vitest run tests/unit/platforms/registry.test.ts -t TC-34`

### TC-35: Setup file order and test tsconfig include

- Covers: AC-21
- Precondition: Vitest config and tsconfig.test.json in the repo
- Steps: Load the resolved Vitest config and read test.setupFiles; parse tsconfig.test.json and read include
- Expected: setupFiles has exactly the SOC-2 native binding setup file at index 0 and tests/setup/platforms.ts at index 1; include contains tests/setup/**
- Command: `npx vitest run tests/unit/platforms/setup-config.test.ts -t TC-35`

### TC-36: Typecheck covers the setup file

- Covers: AC-21
- Precondition: Refactor done with tests/setup/platforms.ts
- Steps: Run npm run typecheck
- Expected: Exit code 0 (tsc -b checks tests/setup/platforms.ts through tsconfig.test.json)
- Command: `npm run typecheck`

### TC-37: Builtins import without Electron, DB or keychain side effects

- Covers: AC-22
- Precondition: Test file mocks 'electron' with a Proxy whose every property read throws and records the read; spies on the db open function and the keychain read function; vi.resetModules() so builtin.ts and its imports load fresh
- Steps: Dynamically import src/main/platforms/builtin.ts; call registerBuiltins(createRegistry()); read the recorded electron reads and the spies
- Expected: Import and call do not throw; 0 electron member reads; db open spy and keychain read spy called 0 times; the fresh registry lists 'facebook'
- Command: `npx vitest run tests/unit/platforms/import-side-effects.test.ts -t TC-37`

### TC-38: retryTarget uses publishMode

- Covers: AC-23
- Precondition: Fake platform with 'feed' (api) and 'manual' (assisted) registered in the test file; failed targets for fake feed, fake manual, fanpage, personal and 'gone'
- Steps: Call SOC-33 retryTarget for each target
- Expected: feed and fanpage -> 'scheduled'; manual and personal -> 'due'; 'gone' rejects with 'Unsupported platform: gone' and stays 'failed'
- Command: `npx vitest run tests/unit/platforms/publish-mode-callsites.test.ts -t TC-38`

### TC-39: Startup revert and crash recovery use publishMode

- Covers: AC-23
- Precondition: Fake platform registered; targets left in 'publishing' for fake feed, fake manual, fanpage, personal and 'gone'
- Steps: Run the SOC-15 startup revert and the SOC-28 crash recovery as at app start
- Expected: manual and personal reverted as SOC-15 personal targets; feed and fanpage handled as SOC-28 fanpage targets; 'gone' 'failed' with one attempt row code 'UNSUPPORTED_PLATFORM' and message 'Unsupported platform: gone'
- Command: `npx vitest run tests/unit/platforms/publish-mode-callsites.test.ts -t TC-39`

### TC-40: Due notifications and Telegram use publishMode

- Covers: AC-23
- Precondition: Fake platform registered; mocked Telegram sender and notification spy; fake clock
- Steps: Tick with due targets for fake manual, personal, fake feed (publish returns failed) and fanpage (mocked Graph code 100), plus a 'gone' target
- Expected: Due notifications for manual and personal only; Telegram reminders for manual and personal; Telegram failure messages for feed, fanpage and 'gone'
- Command: `npx vitest run tests/unit/platforms/publish-mode-callsites.test.ts -t TC-40`

### TC-41: Post assisted visibility helper

- Covers: AC-23
- Precondition: Descriptors from the default registry plus the fake platform
- Steps: Call canPostAssisted for fanpage, personal, fake feed, fake manual and 'gone' targets
- Expected: true for personal and fake manual; false for fanpage, fake feed and 'gone'
- Command: `npx vitest run tests/unit/platforms/publish-mode-callsites.test.ts -t TC-41`

### TC-42: No hard-coded account type branches in core

- Covers: AC-23
- Precondition: Refactor done
- Steps: Scan all .ts/.tsx files under src/ except src/main/platforms/facebook/** for ===, !== or case comparisons with 'fanpage' or 'personal', and for reads of auth_mode
- Expected: No literal comparisons found; auth_mode appears only in the accounts service create write and the migration
- Command: `npx vitest run tests/unit/platforms/publish-mode-callsites.test.ts -t TC-42`

### TC-43: retryAfterMs versus SOC-27 backoff

- Covers: AC-24
- Precondition: Fake 'feed' adapter; fake clock; SOC-27 first backoff B
- Steps: Case 1: publish returns retryable with retryAfterMs = B + 60000; tick. Case 2: retryAfterMs = 1000; tick. Case 3: no retryAfterMs; tick. Case 4: always retryable with retryAfterMs = 1000 until retries run out
- Expected: Next attempt at now + B + 60000, now + B, now + B; case 4 ends 'failed' after the SOC-27 retry limit, with one attempt row per call
- Command: `npx vitest run tests/unit/platforms/fake-platform.test.ts -t TC-43`

### TC-44: Validator and getTextLimit with empty descriptor source

- Covers: AC-25
- Precondition: setDescriptorSource(() => []) in the test (and a case with the module freshly loaded and no source set)
- Steps: Validate text plus 11 images with no targets; validate an empty post with no targets; validate text with a fanpage target; getTextLimit([]) and getTextLimit([fanpage])
- Expected: No limit or capability violations for the first post; empty post still gives 'Add text, media or link'; fanpage target gives error 'Unsupported platform: facebook'; getTextLimit returns null both times; fresh module behaves the same
- Command: `npx vitest run tests/unit/platforms/validator-targets.test.ts -t TC-44`

### TC-45: Editor waits for capabilities

- Covers: AC-25
- Precondition: App started by the test with a test-only launch option that delays platforms:getCapabilities by 2 s, then a second launch where the first call fails and the second succeeds (options honored only in unpackaged test runs)
- Steps: Open the post editor; screenshot while loading; wait for the form; screenshot. Second launch: open the editor; screenshot the error; click Retry; screenshot
- Expected: First: 'Loading platforms…' shown and no editor form, then form with counter '0 / 63,206'. Second: 'Could not load platforms' with Retry; after Retry the form shows. Screenshots saved to CTT_EVIDENCE_DIR (temp folder when not set)
- Command: `npx playwright test tests/e2e/unsupported-platform.spec.ts -g TC-45`

### TC-46: Override loader: unknown keys and invalid files

- Covers: AC-26
- Precondition: Temp files: valid shape with facebook/page/video (max 10 s), 'facebook/page/reel' and 'tiktok/x/video'; a missing path; a file with 'not json'; a file with '[]'; logger spy
- Steps: Load each through the loader option; for the first, checkVideo(20 s video, facebook 'fanpage')
- Expected: First: length error from the override; logger warned 'Ignored video rules override key: facebook/page/reel' and 'Ignored video rules override key: tiktok/x/video' once each. Missing, not-JSON and array files: loader throws VideoRulesOverrideError 'Invalid video rules override: <path>' and registry rules stay in effect
- Command: `npx vitest run tests/unit/platforms/registry.test.ts -t TC-46`
