# SOC-1: Phase 0: Project scaffold (Electron + React + TypeScript, Vitest, Playwright)

- Status: Done
- Depends on: none
- Spec: v4 (locked)
- PR: https://github.com/VyNguyen0102/SocialMedia/pull/1

## Description

Set up the repo with npm, electron-vite, React 18, TypeScript strict, ESLint + Prettier.

Window: secure defaults (contextIsolation=true, sandbox=true, nodeIntegration=false). Because sandbox=true, the preload is bundled by electron-vite and only imports 'electron' (contextBridge, ipcRenderer), no other Node modules.

IPC (all in one allow-list file, src/shared/ipc/channels.ts):
- Request/response: IPC_CHANNELS (channel name -> request/response types). Every later task adds its channels here. First channel: 'app:getVersion'.
- Main-to-renderer events: IPC_EVENTS (event name -> payload type). Every later task that pushes events from main (e.g. jobs:updated, scheduler target-status-changed, update-available/update-downloaded, overdue banner) adds them here. No task may use raw ipcRenderer.on or webContents.send outside the helpers below. First event: 'app:ready' with payload { version: string }, sent by main once the main window finishes loading.
- Preload (src/preload/index.ts) exposes window.api, built by a factory createApi(ipcRenderer) in src/preload/api.ts.
  - window.api.invoke(channel, ...args) is the single generic entry point for requests: if channel is not in IPC_CHANNELS it rejects with Error('Unknown IPC channel: <name>') and never calls ipcRenderer.invoke. Typed helpers (window.api.app.getVersion()) are built on invoke.
  - window.api.on(event, listener) is the single generic entry point for events: if event is not in IPC_EVENTS it throws Error('Unknown IPC event: <name>') synchronously and never calls ipcRenderer.on. Otherwise it registers a wrapper with ipcRenderer.on that calls listener(payload) only (the IpcRendererEvent is never passed to the renderer). It returns an unsubscribe function that calls ipcRenderer.removeListener(event, sameWrapper); calling it twice is a no-op.
- Main:
  - src/main/ipc/register.ts: registerIpcHandlers(handlers) throws at startup if a handler is registered for a channel not in IPC_CHANNELS. 'app:getVersion' returns app.getVersion() (package.json version).
  - src/main/ipc/events.ts: sendEvent(webContents, event, payload), typed against IPC_EVENTS. Throws Error('Unknown IPC event: <name>') for an unlisted event and does not call webContents.send; otherwise calls webContents.send(event, payload) once.

TypeScript:
- Root tsconfig.json has references only. `npm run typecheck` runs `tsc -b` over all projects (all composite, emitDeclarationOnly into an ignored .tsbuild/ folder).
- Each project has its own outDir and tsBuildInfoFile so shared files (src/shared is in node, web and test; tests/e2e/helpers is in node and test) never write to the same declaration path: tsconfig.node.json -> .tsbuild/node (tsBuildInfoFile .tsbuild/node/tsconfig.tsbuildinfo), tsconfig.web.json -> .tsbuild/web, tsconfig.test.json -> .tsbuild/test.
  - tsconfig.node.json: src/main, src/preload, src/shared, config files, tests/e2e.
  - tsconfig.web.json: src/renderer, src/shared.
  - tsconfig.test.json: tests/unit AND tests/e2e/helpers/** (explicitly in its include list). This is the chosen fix for cross-project imports: unit tests import the e2e screenshot helper (tests/e2e/helpers/screenshot.ts), and listing the helper folder in tsconfig.test.json's include avoids TS6307 under `tsc -b`. No project reference from tsconfig.test.json to tsconfig.node.json is used. tsconfig.test.json also includes src/main, src/preload and src/shared by glob, so every unit-test import (api.ts, register.ts, events.ts, channels.ts, ...) is inside the project. Rule: any file a test imports must be in the include of that test's project.
- No source folder may be outside a project. .tsbuild/ is in .gitignore.

Lint: `npm run lint` = `eslint src tests --max-warnings 0`.

Tests:
- Vitest config: include is only tests/unit/**/*.test.ts. Playwright config: testDir tests/e2e, testMatch **/*.spec.ts.
- Collection sentinels (committed, permanent): tests/unit/sentinel.spec.ts and tests/e2e/sentinel.test.ts. Each contains one test that always fails with 'sentinel must not be collected'. Wrong runner configs make them show up in the lists and fail runs.
- Playwright globalSetup runs the electron-vite build before tests, so `npx playwright test ...` works on its own from a fresh clone and never tests a stale build.
- Screenshot helper tests/e2e/helpers/screenshot.ts: takeScreenshot(page, name) writes a PNG into CTT_EVIDENCE_DIR if set, otherwise into <os.tmpdir()>/ctt-evidence; creates the folder recursively if missing; returns the absolute file path.

Scripts: dev, build, typecheck, lint, test (= vitest run, unit only), test:e2e (= playwright test).

## Acceptance criteria

### AC-1

- **Given** a fresh clone after npm install
- **When** npm run typecheck and npm run lint run
- **Then** both exit with code 0; typecheck (tsc -b) covers main, preload, shared, renderer, tests/unit and tests/e2e with no TS6307 error for the unit test that imports tests/e2e/helpers/screenshot.ts; tsconfig.node.json, tsconfig.web.json and tsconfig.test.json each set a distinct outDir (.tsbuild/node, .tsbuild/web, .tsbuild/test) and a distinct tsBuildInfoFile; a type error placed in any of these folders makes typecheck exit non-zero; lint runs on src and tests with --max-warnings 0

### AC-2

- **Given** the app is started from a fresh build
- **When** the main window loads
- **Then** the window is visible, webPreferences has contextIsolation=true, sandbox=true, nodeIntegration=false, and typeof require in the renderer is 'undefined'

### AC-3

- **Given** the real bundled preload in the running app
- **When** the renderer calls window.api.app.getVersion()
- **Then** it resolves to the version string in package.json

### AC-4

- **Given** the allow-list IPC_CHANNELS in src/shared/ipc/channels.ts
- **When** window.api.invoke is called with a channel not in the list
- **Then** it rejects with an error whose message contains 'Unknown IPC channel' and ipcRenderer.invoke is not called; registerIpcHandlers throws for a handler on an unlisted channel

### AC-5

- **Given** the e2e screenshot helper
- **When** a test takes a screenshot
- **Then** a file starting with the PNG signature (89 50 4E 47 0D 0A 1A 0A) is written into CTT_EVIDENCE_DIR if set (folder created recursively if missing), otherwise into <os.tmpdir()>/ctt-evidence, and the helper returns its absolute path

### AC-6

- **Given** the test configs and the sentinel files tests/unit/sentinel.spec.ts and tests/e2e/sentinel.test.ts
- **When** `npx vitest list --filesOnly --json` and `npx playwright test --list --reporter=json` run
- **Then** the Vitest list contains only files matching tests/unit/**/*.test.ts (it contains tests/unit/ipc/bridge.test.ts and contains neither sentinel nor any tests/e2e file); the Playwright list contains only files under tests/e2e ending in .spec.ts (it contains tests/e2e/scaffold.spec.ts and contains neither sentinel nor any tests/unit file); npm run test runs Vitest only

### AC-7

- **Given** the event allow-list IPC_EVENTS in src/shared/ipc/channels.ts containing 'app:ready'
- **When** window.api.on and sendEvent are called
- **Then** window.api.on('app:ready', listener) calls ipcRenderer.on once with 'app:ready'; when the fake ipcRenderer emits (event, payload) the listener is called exactly once with only payload (one argument); the returned unsubscribe calls ipcRenderer.removeListener('app:ready', <the same function passed to ipcRenderer.on>) and a second call does nothing; window.api.on with an unlisted event throws synchronously with a message containing 'Unknown IPC event' and ipcRenderer.on is not called; sendEvent(webContents, 'app:ready', payload) calls webContents.send('app:ready', payload) once; sendEvent with an unlisted event throws with a message containing 'Unknown IPC event' and webContents.send is not called

## Test cases

### TC-1: Typecheck passes on fresh scaffold, covers all projects, separate outDirs

- Covers: AC-1
- Precondition: npm install done
- Steps: Run the typecheck script. During implementation, verify once by hand that a deliberate type error in src/main, src/preload, src/renderer, tests/unit and tests/e2e each makes it fail, then remove it. Confirm tests/unit/e2e-helpers/screenshot.test.ts imports tests/e2e/helpers/screenshot.ts without TS6307. Confirm after the run that .tsbuild/node, .tsbuild/web and .tsbuild/test each exist with their own tsbuildinfo file, and that a second run reports all projects up to date.
- Expected: Exit code 0, no TS errors (including no TS6307), all tsconfig projects checked by tsc -b, each project writes only into its own .tsbuild/<project> folder
- Command: `npm run typecheck`

### TC-2: Lint passes on src and tests with zero warnings

- Covers: AC-1
- Precondition: npm install done
- Steps: Run the lint script (eslint src tests --max-warnings 0)
- Expected: Exit code 0, no errors and no warnings
- Command: `npm run lint`

### TC-3: Real app: secure window, getVersion, unknown channel, and runner collection

- Covers: AC-2, AC-3, AC-4, AC-6
- Precondition: None; Playwright globalSetup builds the app with electron-vite before the test. Sentinel files tests/unit/sentinel.spec.ts and tests/e2e/sentinel.test.ts are committed.
- Steps: 1. Launch Electron from the fresh build via Playwright. 2. Read the main window's webPreferences in the main process. 3. Evaluate typeof require in the renderer. 4. Evaluate window.api.app.getVersion() in the renderer and compare with package.json version. 5. Evaluate window.api.invoke('not:a-channel') in the renderer and capture the rejection message. 6. Take a screenshot with the helper. 7. From the test (Node side), run `npx vitest list --filesOnly --json` with child_process (repo root as cwd), parse the file paths. 8. Run `npx playwright test --list --reporter=json` the same way, parse the spec file paths.
- Expected: Window visible; contextIsolation=true, sandbox=true, nodeIntegration=false; typeof require is 'undefined'; getVersion equals package.json version; invoke rejects with a message containing 'Unknown IPC channel'; PNG saved to CTT_EVIDENCE_DIR or the temp folder. Vitest list: every path matches tests/unit/**/*.test.ts, includes tests/unit/ipc/bridge.test.ts, excludes tests/unit/sentinel.spec.ts and everything under tests/e2e. Playwright list: every path is under tests/e2e and ends in .spec.ts, includes tests/e2e/scaffold.spec.ts, excludes tests/e2e/sentinel.test.ts and everything under tests/unit.
- Command: `npx playwright test tests/e2e/scaffold.spec.ts -g TC-3`

### TC-4: Preload factory: getVersion uses the allowed channel (unit)

- Covers: AC-3
- Precondition: createApi from src/preload/api.ts with a fake ipcRenderer whose invoke('app:getVersion') returns package.json version
- Steps: Call api.app.getVersion()
- Expected: Resolves to package.json version; fake ipcRenderer.invoke called once with 'app:getVersion'
- Command: `npx vitest run tests/unit/ipc/bridge.test.ts -t TC-4`

### TC-5: Allow-lists enforced for channels and events in preload and main (unit)

- Covers: AC-4, AC-7
- Precondition: createApi with a fake ipcRenderer (spies for invoke, on, removeListener; on stores the registered function and lets the test emit to it); registerIpcHandlers with a fake ipcMain; sendEvent with a fake webContents (send spy)
- Steps: 1. Call api.invoke('not:a-channel'). 2. Call registerIpcHandlers with a handler for 'not:a-channel'. 3. Call api.on('app:ready', listener); emit (fakeEvent, { version: '1.2.3' }) through the stored function. 4. Call the returned unsubscribe twice. 5. Call api.on('not:an-event', listener). 6. Call sendEvent(fakeWebContents, 'app:ready', { version: '1.2.3' }). 7. Call sendEvent(fakeWebContents, 'not:an-event', {}).
- Expected: 1. Rejects with message containing 'Unknown IPC channel'; ipcRenderer.invoke not called. 2. Throws with 'Unknown IPC channel'; ipcMain.handle not called for it. 3. ipcRenderer.on called once with 'app:ready'; listener called once with exactly one argument equal to { version: '1.2.3' } (no IpcRendererEvent). 4. removeListener called exactly once, with 'app:ready' and the same function that was passed to ipcRenderer.on. 5. Throws synchronously with 'Unknown IPC event'; ipcRenderer.on call count unchanged. 6. webContents.send called once with ('app:ready', { version: '1.2.3' }). 7. Throws with 'Unknown IPC event'; webContents.send call count unchanged.
- Command: `npx vitest run tests/unit/ipc/bridge.test.ts -t TC-5`

### TC-6: Screenshot helper: set dir, missing dir, unset variable

- Covers: AC-5
- Precondition: Test imports tests/e2e/helpers/screenshot.ts (covered by tsconfig.test.json include). Test controls process.env.CTT_EVIDENCE_DIR and restores it after; fake page whose screenshot() returns valid PNG bytes
- Steps: Case 1: variable set to an existing temp dir. Case 2: variable set to a non-existing nested path under a temp dir. Case 3: variable unset. Each time call takeScreenshot(page, 'tc6') and read the returned path.
- Expected: Case 1: file inside the given dir. Case 2: folder created recursively, file inside it. Case 3: file under <os.tmpdir()>/ctt-evidence. In all cases the returned path is absolute, exists, and the file starts with bytes 89 50 4E 47 0D 0A 1A 0A
- Command: `npx vitest run tests/unit/e2e-helpers/screenshot.test.ts -t TC-6`
