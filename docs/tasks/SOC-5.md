# SOC-5: Phase 0: Packaging (.exe, .dmg) and auto-update from a public releases repo

- Status: Done
- Depends on: [SOC-4](SOC-4.md)
- Spec: v2 (draft)

## Implementation notes

- Built with electron-builder 26; config in `electron-builder.yml`, steps in `docs/RELEASING.md`.
- Changed: each Mac processor is built on its own runner, one after the other, because ffmpeg, ffprobe and sharp are only installed for the machine's processor. The second Mac build overwrites `latest-mac.yml`; the app only reads the version from it.
- The renderer reads one update state (`update:get`, `update:changed`) instead of separate events.
- `ffprobe-static` was replaced by `@ffprobe-installer/ffprobe`: its Apple Silicon file was an Intel program.
- Checked: the Intel .dmg/.zip builds, and the packaged app starts and imports a video. Not checked: Windows, Apple Silicon, the GitHub workflow, a real update.

## Description

Package the app and ship updates through GitHub Releases. The code stays in the private repo VyNguyen0102/SocialMedia. Releases go to a separate public repo, VyNguyen0102/SocialMedia-releases, so electron-updater can read them without a token. No token is ever shipped in the app.

Build (electron-builder):
- Windows: NSIS .exe, x64. Writes latest.yml.
- macOS: dmg + zip, both x64 and arm64. The zip target is required: electron-builder only writes latest-mac.yml with the zip entries MacUpdater needs when zip is built. Both arches are built in ONE mac CI job, so only one latest-mac.yml is published.
- macOS is ad-hoc signed (mac.identity "-"). identity must never be null: Apple Silicon will not run a fully unsigned app. No Developer ID and no notarization for now. Windows is unsigned.
- publish: provider github, owner VyNguyen0102, repo SocialMedia-releases, releaseType draft.

CI (GitHub Actions, in the private repo):
- Runs on tags matching v*.*.*. Jobs: windows-latest (--win --x64) and macos-latest (--mac --x64 --arm64).
- First step in each job: scripts/check-tag-version fails the job when the tag (vX.Y.Z) does not equal "v" + package.json version. electron-builder names the release from package.json, not from the tag.
- permissions: contents: write. Uploading to the other repo needs a fine-grained PAT with Contents read/write on SocialMedia-releases only. It is stored as the secret RELEASES_TOKEN and passed to electron-builder as GH_TOKEN.
- Artifacts uploaded to the draft release: the .exe, latest.yml, both .dmg files, both .zip files, latest-mac.yml and the blockmaps.
- Publishing the draft is a manual release step. electron-updater ignores drafts. docs/RELEASING.md describes the steps: bump the version, tag, wait for both jobs, check the assets, click Publish.

Updater (main process, src/main/update):
- Skipped completely in dev (app.isPackaged false): no check, no timer.
- Automatic check at startup, then every 6 hours while the app runs (tray). Automatic checks are silent on any error (offline, 404, rate limit, missing latest*.yml). They log a warning and show nothing. A banner for a given version is shown at most once per app run.
- Windows: autoDownload true. On update-downloaded the renderer shows "Version X is ready. Restart to update". On click: pause the scheduler (SOC-28), wait up to 120 s for in-flight publishes to finish, then set the isQuitting flag (so close-to-tray lets the quit through) and call autoUpdater.quitAndInstall(). If publishes are still running after 120 s, the app does not quit. It resumes the scheduler and shows "Publishing in progress. Try again in a moment."
- macOS: autoDownload false (an ad-hoc signed app cannot be installed by Squirrel.Mac). On update-available the renderer shows "Version X is available" with a Download button. The button opens https://github.com/VyNguyen0102/SocialMedia-releases/releases/tag/vX in the browser.
- One 'error' listener is always registered on autoUpdater, so errors never reach a default handler or become unhandled rejections.

Settings > About shows app.getVersion() and a "Check for updates" button. A manual check always gives feedback: "Checking...", then "You are up to date", "Version X is available" (or the Windows download/restart flow), or "Could not check for updates" on any error. In dev the button is disabled and shows "Updates are disabled in development".

All banner and About strings are in the en and vi catalogs (SOC-4).

## Workflow

Async update checks (startup, periodic, manual), platform branches, a silent vs. visible error path, and coordination with the scheduler before quitting.

```mermaid
flowchart TD
  S[App start] --> K{Packaged?}
  K -->|no| X[No check, no timer]
  K -->|yes| A[Automatic check at start and every 6 h]
  U[About: Check for updates] --> C[Show Checking...]
  A --> B[Read latest*.yml from public releases repo]
  C --> B
  B -->|error or offline| E{Manual?}
  E -->|no| L[Log warning, show nothing]
  E -->|yes| EM[Show Could not check for updates]
  B -->|no newer version| N{Manual?}
  N -->|no| Z[Do nothing]
  N -->|yes| UT[Show You are up to date]
  B -->|newer version| SEEN{Banner for this version already shown?}
  SEEN -->|yes, automatic| Z
  SEEN -->|no| P{Platform}
  P -->|Windows| D[Download in background] --> R[Banner: Restart to update]
  R -->|click| PS[Pause scheduler, wait for in-flight publishes up to 120 s]
  PS -->|done| Q[Set isQuitting, quitAndInstall]
  PS -->|timeout| RS[Resume scheduler, show Publishing in progress]
  P -->|macOS| M[Banner: Version X available] -->|click| O[Open release page in browser]
  T[CI on tag vX.Y.Z] --> V{Tag equals package.json version?}
  V -->|no| F[Job fails]
  V -->|yes| BLD[Build win + mac, upload to draft release] --> PUB[Maintainer publishes draft by hand] --> B
```

## Acceptance criteria

### AC-1

- **Given** the electron-builder config and .github/workflows/release.yml
- **When** they are loaded
- **Then** win target is nsis x64; mac targets are dmg and zip, each for x64 and arm64; mac.identity is "-" (not null); publish is provider github, owner VyNguyen0102, repo SocialMedia-releases, releaseType draft; the workflow triggers on tags v*.*.*, has permissions contents: write, passes secrets.RELEASES_TOKEN as GH_TOKEN, builds both mac arches in a single job, and runs the tag/version check before building

### AC-2

- **Given** a CI run for git tag vX.Y.Z
- **When** scripts/check-tag-version runs
- **Then** it exits 0 when package.json version equals X.Y.Z, and exits non-zero with a message naming both values when they differ or the tag is not in vX.Y.Z format

### AC-3

- **Given** a packaged app on Windows, a newer published release exists and no publish is in flight
- **When** the update finishes downloading and the user clicks the banner button
- **Then** the renderer receives an update-ready event with the version, the scheduler is paused, isQuitting is set to true, and autoUpdater.quitAndInstall is called once

### AC-4

- **Given** a packaged app on Windows with a publish still in flight
- **When** the user clicks 'Restart to update' and the publish does not finish within 120 s
- **Then** quitAndInstall is not called, isQuitting stays false, the scheduler is resumed, and the message 'Publishing in progress. Try again in a moment.' is sent to the renderer; if the publish finishes within 120 s, quitAndInstall is called after it finishes

### AC-5

- **Given** a packaged app on macOS and a newer published release exists
- **When** the update check runs
- **Then** autoDownload is false, downloadUpdate is never called, the renderer receives an update-available event with the version, and the banner action calls shell.openExternal with https://github.com/VyNguyen0102/SocialMedia-releases/releases/tag/v<version>

### AC-6

- **Given** a packaged app
- **When** an automatic check fails in any way (checkForUpdates rejects, or autoUpdater emits 'error', e.g. offline, 404, rate limit, missing latest*.yml)
- **Then** exactly one warning is logged, no banner, dialog or status event is sent to the renderer, and no unhandled rejection or uncaught exception occurs

### AC-7

- **Given** the app runs in dev mode (app.isPackaged false)
- **When** it starts and runs for more than 6 hours
- **Then** checkForUpdates is never called and no update timer is created

### AC-8

- **Given** a packaged app that has been running
- **When** 6 hours pass since the last check
- **Then** checkForUpdates is called again; a banner for a version already shown in this run is not sent again, and an already downloaded version is not downloaded again

### AC-9

- **Given** Settings > About in a packaged app
- **When** the user clicks 'Check for updates'
- **Then** the status shows 'Checking...', then exactly one of 'You are up to date', 'Version X is available' or 'Could not check for updates' (the last one for any error, including offline); the button is disabled while checking

### AC-10

- **Given** Settings > About
- **When** it is opened
- **Then** it shows the value of app.getVersion(); in dev mode the check button is disabled and shows 'Updates are disabled in development'

### AC-11

- **Given** the renderer with language set to en or vi
- **When** the main process sends update-ready (Windows) or update-available (macOS)
- **Then** the banner shows the translated text containing the version, and clicking its button calls the matching preload API (update.install or update.openReleasePage); all update and About strings exist in both catalogs

### AC-12

- **Given** installers built by CI
- **When** they are installed and launched for the first time
- **Then** on Windows 11 the SmartScreen prompt is passed with 'More info > Run anyway' and the main window opens; on macOS 14+ (Apple Silicon and Intel) the app does not show 'is damaged', the Gatekeeper prompt is passed with right-click > Open or System Settings > Privacy & Security > Open Anyway, and the main window opens

## Test cases

### TC-1: Builder config and release workflow

- Covers: AC-1
- Precondition: electron-builder config and .github/workflows/release.yml present
- Steps: Load the builder config and parse the workflow YAML
- Expected: win nsis x64; mac dmg+zip for x64 and arm64; mac.identity is '-'; publish github VyNguyen0102/SocialMedia-releases draft; tag trigger v*.*.*; permissions contents: write; GH_TOKEN from secrets.RELEASES_TOKEN; one mac job with --x64 --arm64; tag check step comes before the build step
- Command: `npx vitest run tests/unit/build/builder-config.test.ts -t TC-1`

### TC-2: Windows update: download, banner, quitAndInstall

- Covers: AC-3
- Precondition: electron-updater, scheduler and BrowserWindow mocked; platform win32; isPackaged true; no publishes in flight
- Steps: Start updater; emit update-downloaded with version 1.2.0; call the install IPC handler
- Expected: update-ready sent with 1.2.0; scheduler.pause called; isQuitting true before quitAndInstall; quitAndInstall called once
- Command: `npx vitest run tests/unit/update/updater.test.ts -t TC-2`

### TC-3: macOS notify-only flow

- Covers: AC-5
- Precondition: Updater and shell mocked; platform darwin; isPackaged true
- Steps: Start updater; emit update-available with version 1.2.0; call the open-release-page IPC handler
- Expected: autoDownload false; downloadUpdate not called; update-available sent with 1.2.0; shell.openExternal called with https://github.com/VyNguyen0102/SocialMedia-releases/releases/tag/v1.2.0
- Command: `npx vitest run tests/unit/update/updater.test.ts -t TC-3`

### TC-4: Automatic check errors are silent

- Covers: AC-6
- Precondition: Updater mocked; isPackaged true; process unhandledRejection and uncaughtException spies attached
- Steps: Case A: checkForUpdates rejects with ENOTFOUND. Case B: autoUpdater emits 'error' with a 404. Case C: emits 'error' with 'Cannot find latest-mac.yml'. Case D: 403 rate limit
- Expected: Each case: one warning logged; no event sent to the renderer; no unhandledRejection or uncaughtException
- Command: `npx vitest run tests/unit/update/updater.test.ts -t TC-4`

### TC-5: No check or timer in dev

- Covers: AC-7
- Precondition: isPackaged false; fake timers
- Steps: Run the startup hook; advance time by 7 hours
- Expected: checkForUpdates not called; no interval registered
- Command: `npx vitest run tests/unit/update/updater.test.ts -t TC-5`

### TC-6: Restart waits for in-flight publishes

- Covers: AC-4
- Precondition: Windows, packaged, update downloaded; scheduler mock reports one in-flight publish; fake timers
- Steps: Case A: click install; publish never finishes; advance 120 s. Case B: click install; publish finishes after 30 s
- Expected: A: quitAndInstall not called, isQuitting false, scheduler.resume called, 'publishing in progress' message sent. B: quitAndInstall called once after the publish finished
- Command: `npx vitest run tests/unit/update/updater.test.ts -t TC-6`

### TC-7: Periodic check without duplicate banners

- Covers: AC-8
- Precondition: Packaged; fake timers; updater mocked to report version 1.2.0 every time
- Steps: Start; advance 6 h; advance another 6 h
- Expected: checkForUpdates called 3 times; banner event for 1.2.0 sent once; on Windows the download is not started again after it finished
- Command: `npx vitest run tests/unit/update/updater.test.ts -t TC-7`

### TC-8: Manual check gives feedback

- Covers: AC-9
- Precondition: Packaged; updater mocked
- Steps: Call the manual-check IPC handler three times: no update, update 1.2.0, network error (offline)
- Expected: Status events: checking then up-to-date; checking then available 1.2.0; checking then error. The manual error is sent to the renderer while still being logged
- Command: `npx vitest run tests/unit/update/updater.test.ts -t TC-8`

### TC-9: Tag and package.json version check

- Covers: AC-2
- Precondition: scripts/check-tag-version exported as a function and CLI
- Steps: Run with tag v1.2.3 and version 1.2.3; tag v1.2.3 and version 1.2.4; tag 1.2.3; tag v1.2
- Expected: First exits 0; the others exit non-zero, and the mismatch message names both 1.2.3 and 1.2.4
- Command: `npx vitest run tests/unit/build/tag-version.test.ts -t TC-9`

### TC-10: About page and manual check UI

- Covers: AC-9, AC-10
- Precondition: App launched by Playwright with the test updater stub (enabled only by a test flag) set to report offline, then up to date
- Steps: Open Settings > About; screenshot; click Check for updates while offline; screenshot; click again with stub set to up to date; screenshot
- Expected: Version equals package.json version; 'Checking...' shown and button disabled during the check; then 'Could not check for updates'; then 'You are up to date'. Screenshots saved to CTT_EVIDENCE_DIR
- Command: `npx playwright test tests/e2e/update.spec.ts -g TC-10`

### TC-11: Update banners in en and vi

- Covers: AC-11
- Precondition: App launched by Playwright with the test updater stub; language en, then vi
- Steps: Emit update-ready 1.2.0 (win mode); screenshot; click button. Emit update-available 1.2.0 (mac mode); screenshot; click button. Switch to vi and repeat
- Expected: Banner text in the active language contains 1.2.0; buttons call update.install and update.openReleasePage (recorded by the stub); en and vi catalogs both contain every update.* and about.* key. Screenshots saved to CTT_EVIDENCE_DIR
- Command: `npx playwright test tests/e2e/update.spec.ts -g TC-11`

### TC-12: Installers install and launch on real machines

- Covers: AC-12
- Precondition: CI produced the .exe and both .dmg files for a test tag; draft published
- Steps: Windows 11: run the .exe, choose More info > Run anyway, launch. macOS 14+ on Apple Silicon and on Intel: open the dmg, copy to Applications, right-click > Open (or Privacy & Security > Open Anyway), launch
- Expected: No 'is damaged' message on macOS; main window with the sidebar opens on all three machines
- Manual: Needs real Windows and macOS machines and the OS first-launch security prompts, which cannot be automated.
