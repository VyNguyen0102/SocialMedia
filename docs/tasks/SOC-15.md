# SOC-15: Phase 2: Assisted posting for personal profiles (user clicks Post)

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-11](SOC-11.md), [SOC-14](SOC-14.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Code.** `src/main/assisted/`. `automation.ts` exports only `open`, `fill` and `attach`; `click.ts` holds the only click and refuses everything except the composer trigger and the Photo/video button, also when such an element turns out to be the Post button.
- **Status changes.** Starting and ending go through `startAssisted`, `endAssisted` and `cancelAllAssisted` in the targets repository, not through the transition table. There is no separate status-rules file.
- **Startup.** `scheduler.start()` first restores posts by hand to their old status, then treats other `publishing` targets as unknown results.
- **Test address.** `SMM_TEST_FACEBOOK` replaces the website, so there is no `SMM_FB_BASE_URL`. `SMM_ASSISTED_TIMEOUT_MS` works in unpackaged builds only.
- **Not tested on the real Facebook website.** The selectors were written without access to it and may need a correction in `selectors.json` or in the user's `assisted-selectors.json`.

## Description

Semi-automatic posting for post targets on personal profiles. The app fills the Facebook composer. The user always clicks Post.

ENTRY POINTS
- 'Post assisted' button on each personal-profile target in the Posts list row (SOC-14) and in the editor's target list (saved posts only).
- Main-process API startAssisted(targetId) over IPC, so SOC-31's Due panel can call it later.
- The button is never shown for fanpage targets.

CONTENT
- Text and media come from resolveContent(post, account) (SOC-18). Until SOC-18 exists, SOC-15 ships src/main/posts/resolve-content.ts with the same signature. It returns the base text and base media. SOC-18 replaces its body.
- Link: if the post has a link and the text does not already contain that exact URL, append it at the end after one blank line (text + "\n\n" + link).
- Videos are attached the same way as images: same file input, same call, in the post's media order.

FLOW (main process, src/main/assisted/)
1. Check account health (SOC-10). If logged_out or checkpoint: stop before opening anything (see errors).
2. Set the target to 'publishing' and save the start status in post_targets.assisted_from_status.
3. Open or focus the account's tab (SOC-11) and load facebook.com. The base URL can be overridden by SMM_FB_BASE_URL only when the app is not packaged (for tests).
4. Wait for the composer trigger, click it, wait for the composer textbox. Timeout: 20 000 ms by default. It is injectable via SMM_ASSISTED_TIMEOUT_MS only when the app is not packaged.
5. Fill the text with a synthetic paste event (DataTransfer with text/plain). No key events are sent. Read back the composer's innerText. Compare after normalizing: NFC, CRLF to LF, trailing whitespace trimmed.
6. Attach media with the debugger protocol (DOM.setFileInputFiles) on the file input. Then wait up to the same timeout until the attachment preview count equals the file count.
7. Show the review banner above the tab: 'Review and click Post on Facebook', with 'I posted it', 'Skip' and 'Cancel'.

AUTOMATION MODULE AND GUARD
- src/main/assisted/automation.ts exports exactly { open, fill, attach }. Nothing else.
- All clicks go through one internal helper, click(selectorKey). It allows only the keys composerTrigger and photoVideoButton. Any other key, including postButton, throws AssistedGuardError before touching the page.
- No code in the module sends Enter key events or calls form.submit / requestSubmit.

SELECTORS
- Bundled file src/main/assisted/selectors.json: { version, keys }. Keys: composerTrigger, composerTextbox, photoVideoButton, fileInput, attachmentPreview, postButton (postButton is used only for the guard denylist, never for actions).
- Each key holds an ordered list of candidates. Role or structure-based candidates come first, then label candidates for 'en' ('Create a post', "What's on your mind", 'Photo/video') and 'vi' ('Tạo bài viết', 'Bạn đang nghĩ gì', 'Ảnh/video'). The first candidate that matches wins.
- Override: <userData>/assisted-selectors.json, same schema, optional. A key in the override replaces that key's bundled list. Keys missing from the override use the bundled list. If the override is not valid JSON or fails schema validation, the app ignores the whole file, logs a warning (SOC-6) and shows 'Selector override file is invalid, using built-in selectors' once in the banner. The override cannot change the click allowlist.
- Settings > Browser gets an 'Open selector override folder' button.

STATUSES
- The flow can start from draft, scheduled, due or overdue. For publishing, posted, failed or skipped, the button is disabled, with a tooltip showing the current status.
- While the flow or banner is active, the target is 'publishing'.
- 'I posted it': publishing to posted, posted_manually=1, posted_at=now.
- 'Skip': publishing to skipped.
- 'Cancel', closing the account tab, or an error that stops the flow: publishing back to assisted_from_status.
- On app start, every personal-profile target still in 'publishing' with assisted_from_status set goes back to that status.
- In all cases assisted_from_status is cleared when the flow ends.
- Temporary rule until SOC-27: these transitions live in src/main/assisted/status-rules.ts, which allows only the transitions listed above. SOC-27 must include them in its status machine and then replace this file.

MIGRATION (owned by SOC-15)
- Adds post_targets.posted_manually INTEGER NOT NULL DEFAULT 0 and post_targets.assisted_from_status TEXT NULL.
- If SOC-14's status CHECK constraint does not include the full SOC-27 list (draft, scheduled, publishing, due, posted, failed, overdue, skipped), this migration widens it to that list.
- SOC-27 must not add these columns again.

FALLBACK FOLDER
- Copy this target's media into <os temp>/smm-assisted/<targetId>/ with ordered readable names: 01.jpg, 02.png, 03.mp4 (zero-padded index plus the original extension). Then reveal it with shell.openPath(folder).
- The folder is deleted on 'I posted it', 'Skip' or 'Cancel'. On app start, folders whose target is not in 'publishing' are deleted.

ERRORS
(a) The account is logged_out or checkpoint before start, or the tab lands on a URL with path /login or containing /checkpoint/ during the flow: stop, show the reason in the banner, update account health through the SOC-10 health service (logged_out or checkpoint), and revert the status. No fallback.
(b) A media file is missing on disk, setFileInputFiles fails, or the preview count is lower than the file count at timeout, after the composer opened: keep the filled text. Run the fallback for media only: build the folder from the files that exist and reveal it. The banner lists the files that failed or are missing by their ordered name.
(c) The text cannot be filled or reads back different: full fallback. Copy the text to the clipboard, build and reveal the folder, and show instructions that tell the user to clear the composer and paste.
(d) 'Post assisted' is clicked while a flow runs for the same target: focus the existing tab and banner. If the flow runs for a different target on the same account: do not start; focus the existing flow and show 'Finish or skip the current post on this account first'.
(e) Composer not found within the timeout: full fallback as in (c), with instructions on how to open the composer.
After every fallback (b, c, e), the banner with 'I posted it', 'Skip' and 'Cancel' is shown.

## Workflow

User, app and Facebook tab share the flow, with several fallback and error branches, status changes and a final user decision.

```mermaid
sequenceDiagram
  participant U as User
  participant A as App
  participant FB as Facebook tab
  U->>A: Post assisted (target in draft/scheduled/due/overdue)
  alt flow already running for target or account
    A-->>U: Focus existing flow
  else account logged_out or checkpoint
    A-->>U: Show reason, no fallback
  else ok
    A->>A: status publishing, save assisted_from_status
    A->>FB: Open tab, load facebook.com
    alt lands on /login or /checkpoint/
      A->>A: Update health, revert status
      A-->>U: Show reason, no fallback
    else composer found within timeout
      A->>FB: Paste text, read back
      alt text mismatch
        A-->>U: Full fallback: clipboard, temp folder, instructions
      else text ok
        A->>FB: setFileInputFiles(media)
        alt some media missing or failed
          A-->>U: Media fallback: temp folder + failed list
        end
      end
      A-->>U: Banner: review and click Post
    else timeout
      A-->>U: Full fallback: clipboard, temp folder, instructions + banner
    end
    U->>FB: Clicks Post (never the app)
    alt I posted it
      A->>A: posted, posted_manually=1, delete temp folder
    else Skip
      A->>A: skipped, delete temp folder
    else Cancel or tab closed
      A->>A: back to assisted_from_status, delete temp folder
    end
  end
```

## Acceptance criteria

### AC-1

- **Given** a healthy personal-profile account, a target in 'scheduled' whose resolved text has 3 lines with emoji and Vietnamese diacritics, a link https://example.com/a not in the text, and media [image1.jpg, image2.png, video.mp4], and a fake Facebook page served at SMM_FB_BASE_URL
- **When** 'Post assisted' is clicked
- **Then** the account tab opens and is focused, the composer opens, the composer innerText equals the text + "\n\n" + link after normalization, the file input holds exactly 3 files in that order, the review banner shows 'I posted it', 'Skip' and 'Cancel', and the target status is 'publishing'

### AC-2

- **Given** the fake page counts click events and form submit events on its Post button, and all Enter keydown events (any modifiers) in the composer
- **When** the assisted flow completes up to the review banner
- **Then** the click counter, the submit counter and the Enter keydown counter are all 0

### AC-3

- **Given** the automation module
- **When** the guard test runs
- **Then** Object.keys of the module's exports equals exactly ['attach','fill','open'] (sorted), click('composerTrigger') and click('photoVideoButton') are accepted, and click('postButton') and click('unknownKey') throw AssistedGuardError without dispatching any event to the page

### AC-4

- **Given** a fake page where no composerTrigger candidate matches and SMM_ASSISTED_TIMEOUT_MS=500
- **When** the timeout passes
- **Then** the clipboard holds the text with the appended link, <os temp>/smm-assisted/<targetId>/ contains exactly 01.jpg, 02.png, 03.mp4 with the same bytes as the source files, shell.openPath was called with that folder path, the fallback instructions are shown, and the banner with 'I posted it', 'Skip' and 'Cancel' is shown

### AC-5

- **Given** two targets in 'publishing' with active banners and fallback folders
- **When** the user clicks 'I posted it' on the first and 'Skip' on the second
- **Then** the first becomes posted with posted_manually=1 and posted_at set, the second becomes skipped with posted_manually=0, assisted_from_status is NULL on both, and both fallback folders no longer exist

### AC-6

- **Given** personal targets in each status: draft, scheduled, due, overdue, publishing, posted, failed, skipped
- **When** the flow is started for each
- **Then** it starts only for draft, scheduled, due and overdue (status becomes publishing, assisted_from_status holds the start status); for the others it is rejected with error code 'invalid_status' and the button is disabled with a tooltip; 'Cancel' or closing the tab returns the target to assisted_from_status

### AC-7

- **Given** the app was closed while a personal target was 'publishing' with assisted_from_status='due', and its fallback folder exists
- **When** the app starts
- **Then** the target status is 'due', assisted_from_status is NULL, and the folder is deleted

### AC-8

- **Given** a database at the schema version before this task
- **When** migrations run
- **Then** post_targets has posted_manually INTEGER NOT NULL DEFAULT 0 and assisted_from_status TEXT NULL, existing rows have posted_manually=0, and every status in the SOC-27 list can be stored

### AC-9

- **Given** the account's health is logged_out or checkpoint
- **When** 'Post assisted' is clicked
- **Then** no tab is opened, the banner shows 'Account is logged out' or 'Account needs a checkpoint check', the target status is unchanged, the clipboard is unchanged and no fallback folder is created

### AC-10

- **Given** the fake page redirects to /login or to /checkpoint/123 after load
- **When** the flow runs
- **Then** the flow stops, the banner shows the matching reason, the account health becomes logged_out or checkpoint, the target returns to its start status, and no fallback runs (clipboard unchanged, no folder, openPath not called)

### AC-11

- **Given** a target with 3 media items where 02.png is missing on disk
- **When** the flow runs on the fake page
- **Then** the composer text equals the expected text, the file input holds the 2 existing files, the fallback folder holds 01.jpg and 03.mp4 and is revealed, and the banner lists '02.png missing'

### AC-12

- **Given** a fake page whose composer drops every second character on paste
- **When** the flow runs
- **Then** the read-back mismatch triggers the full fallback: clipboard holds the full text, folder revealed, instructions include 'clear the composer and paste', and the banner with 'I posted it', 'Skip' and 'Cancel' is shown

### AC-13

- **Given** a flow is active for target T1 on account A
- **When** 'Post assisted' is clicked again for T1, and then for target T2 on account A
- **Then** for T1 the existing tab and banner are focused and no second flow starts; for T2 no flow starts, T2's status is unchanged and the message 'Finish or skip the current post on this account first' is shown

### AC-14

- **Given** a fake page with Vietnamese labels only ('Tạo bài viết', 'Bạn đang nghĩ gì', 'Ảnh/video') and no role-based attributes
- **When** the flow runs
- **Then** the composer opens, the text is filled exactly and all files are attached, as in AC-1

### AC-15

- **Given** the bundled selectors and an override file in userData
- **When** selectors are loaded
- **Then** with a valid override replacing composerTrigger, composerTrigger uses the override list and every other key uses the bundled list; with an invalid override (bad JSON or wrong schema), all keys use the bundled lists, one warning is logged and the notice flag is set; every key's candidate list is ordered role/structure first, then en and vi labels

### AC-16

- **Given** a post with one fanpage target and one personal-profile target
- **When** the Posts list and the editor's target list are shown
- **Then** 'Post assisted' is shown only on the personal-profile target, in both places

### AC-17

- **Given** a post with base text, a link and an account override (or no SOC-18 yet)
- **When** assisted content is built
- **Then** text and media come from resolveContent(post, account); the link is appended after one blank line only when the text does not already contain that exact URL; videos are in the same media list as images, in post order

## Test cases

### TC-1: Fill composer on fake Facebook page (en)

- Covers: AC-1
- Precondition: Fake Facebook page served locally with role-based and English selectors. App launched with SMM_FB_BASE_URL. Personal account healthy. Target 'scheduled' with 3-line text (emoji, Vietnamese diacritics), link, 2 images and 1 video.
- Steps: Click 'Post assisted' on the target row. Wait for the banner. Read composer innerText and the file input file names through the DOM. Read the target status. Save a screenshot.
- Expected: innerText equals text + "\n\n" + link after normalization; file names are [image1.jpg, image2.png, video.mp4] in order; banner shows 3 buttons; status is publishing.
- Command: `npx playwright test tests/e2e/assisted-post.spec.ts -g TC-1`

### TC-2: Post button never clicked or submitted, no Enter keys

- Covers: AC-2
- Precondition: Fake page with counters on Post button click, form submit and Enter keydown in the composer
- Steps: Run the full flow to the banner with multi-line text. Read the three counters from the page.
- Expected: All three counters are 0.
- Command: `npx playwright test tests/e2e/assisted-post.spec.ts -g TC-2`

### TC-3: Guard: exact API and click allowlist

- Covers: AC-3
- Precondition: Automation module with a mocked webContents/debugger
- Steps: Check sorted export keys. Call click with composerTrigger, photoVideoButton, postButton and unknownKey.
- Expected: Keys equal ['attach','fill','open']. The first two dispatch to the mock. postButton and unknownKey throw AssistedGuardError, and the mock gets no call.
- Command: `npx vitest run tests/unit/assisted/guard.test.ts -t TC-3`

### TC-4: Fallback when composer is missing

- Covers: AC-4
- Precondition: Fake page without a composer trigger. SMM_ASSISTED_TIMEOUT_MS=500. shell.openPath stubbed in the main process to record its argument.
- Steps: Run the flow. Read the clipboard via the main process. List the fallback folder and compare file hashes. Read the recorded openPath argument. Save a screenshot.
- Expected: Clipboard has text + link. Folder has exactly 01.jpg, 02.png, 03.mp4 with matching hashes. openPath was called with the folder path. Instructions and the 3-button banner are visible.
- Command: `npx playwright test tests/e2e/assisted-post.spec.ts -g TC-4`

### TC-5: User confirms or skips; folders deleted

- Covers: AC-5
- Precondition: In-memory DB with two targets in publishing with assisted_from_status set, and a fallback folder for each
- Steps: Call confirmPosted on the first and skip on the second. Read the rows and check the folders.
- Expected: First: posted, posted_manually=1, posted_at set. Second: skipped, posted_manually=0. Both have assisted_from_status NULL. Both folders are gone.
- Command: `npx vitest run tests/unit/assisted/assisted-service.test.ts -t TC-5`

### TC-6: Vietnamese Facebook UI

- Covers: AC-14
- Precondition: Fake page with Vietnamese labels only and no role attributes
- Steps: Run the flow with the AC-1 target. Read the composer text and the file input through the DOM. Save a screenshot.
- Expected: Text matches exactly. 3 files attached in order. Banner shown.
- Command: `npx playwright test tests/e2e/assisted-post.spec.ts -g TC-6`

### TC-7: Redirect to login or checkpoint stops the flow

- Covers: AC-10
- Precondition: Two fake page variants: one redirects to /login, one to /checkpoint/123. openPath stubbed. Clipboard set to 'sentinel'.
- Steps: Run the flow once per variant. Read the banner, account health, target status, clipboard, temp folder and the openPath record. Save a screenshot.
- Expected: Banner shows the reason. Health is logged_out or checkpoint. Status is back to scheduled. Clipboard is 'sentinel'. No folder exists. openPath was not called.
- Command: `npx playwright test tests/e2e/assisted-post.spec.ts -g TC-7`

### TC-8: Missing media file: media-only fallback

- Covers: AC-11
- Precondition: Target with 3 media where the second file is deleted from disk. openPath stubbed.
- Steps: Run the flow. Read the composer text, the file input, the folder listing and the banner. Save a screenshot.
- Expected: Text matches. File input holds 2 files. Folder holds 01.jpg and 03.mp4. openPath called. Banner lists '02.png missing'.
- Command: `npx playwright test tests/e2e/assisted-post.spec.ts -g TC-8`

### TC-9: Text read-back mismatch: full fallback

- Covers: AC-12
- Precondition: Fake page whose composer drops every second character on paste. openPath stubbed.
- Steps: Run the flow. Read the clipboard, the openPath record and the banner. Save a screenshot.
- Expected: Clipboard holds the full text. openPath called. Instructions include 'clear the composer and paste'. 3-button banner shown.
- Command: `npx playwright test tests/e2e/assisted-post.spec.ts -g TC-9`

### TC-10: Second click on same target or account

- Covers: AC-13
- Precondition: Service with a fake browser controller. Flow active for T1 on account A. T2 on account A in 'scheduled'.
- Steps: Call startAssisted(T1), then startAssisted(T2).
- Expected: T1: focus called, no new flow. T2: result code 'account_busy' with the message, status still scheduled, flow count is 1.
- Command: `npx vitest run tests/unit/assisted/flow-rules.test.ts -t TC-10`

### TC-11: Allowed start statuses and cancel

- Covers: AC-6
- Precondition: In-memory DB with one personal target per status
- Steps: Call startAssisted for each. Then call cancel on one started target, and simulate tab close on another.
- Expected: Started only for draft, scheduled, due, overdue (status publishing, assisted_from_status set). Others return 'invalid_status'. Cancel and tab close restore the start status and clear assisted_from_status.
- Command: `npx vitest run tests/unit/assisted/flow-rules.test.ts -t TC-11`

### TC-12: Migration adds posted_manually and assisted_from_status

- Covers: AC-8
- Precondition: DB migrated to the version before this task, with one existing target row
- Steps: Run the remaining migrations. Inspect PRAGMA table_info. Update the row to each SOC-27 status.
- Expected: Both columns exist with the stated types and defaults. The existing row has posted_manually=0. All 8 statuses can be saved.
- Command: `npx vitest run tests/unit/db/assisted-migration.test.ts -t TC-12`

### TC-13: Selector loading, override and candidate order

- Covers: AC-15, AC-14
- Precondition: Temp userData dir. Bundled selectors.json.
- Steps: Load with no override, with a valid override for composerTrigger, with bad JSON, and with a wrong-schema file. Check the candidate order of each bundled key.
- Expected: Valid override replaces only composerTrigger. Invalid files fall back to bundled, log 1 warning and set the notice flag. Every key lists role/structure candidates before en and vi label candidates, and has at least one en and one vi label where a label exists.
- Command: `npx vitest run tests/unit/assisted/selectors.test.ts -t TC-13`

### TC-14: Entry point only on personal-profile targets

- Covers: AC-16
- Precondition: Post with one fanpage target and one personal-profile target
- Steps: Open the Posts list, then the editor. Count 'Post assisted' buttons per target. Save screenshots.
- Expected: Exactly one button in each place, on the personal-profile target only.
- Command: `npx playwright test tests/e2e/assisted-entry.spec.ts -g TC-14`

### TC-15: Startup recovery of stuck publishing targets

- Covers: AC-7
- Precondition: DB with a personal target in publishing and assisted_from_status='due'. A fallback folder exists for it. Another stale folder exists for a posted target.
- Steps: Run the startup recovery routine.
- Expected: Target is due with assisted_from_status NULL. Both folders are deleted.
- Command: `npx vitest run tests/unit/assisted/flow-rules.test.ts -t TC-15`

### TC-16: Content from resolveContent with link rule

- Covers: AC-17
- Precondition: resolveContent stub returning base content. Posts with: link not in text, link already in text, no link, mixed images and video.
- Steps: Build assisted content for each.
- Expected: Link appended after one blank line only in the first case. Text unchanged otherwise. The media list keeps post order with the video included.
- Command: `npx vitest run tests/unit/assisted/content.test.ts -t TC-16`

### TC-17: Fallback folder naming and cleanup

- Covers: AC-4, AC-5
- Precondition: Media files stored as <sha256>.<ext> in a temp media dir
- Steps: Build the fallback folder for a target with 3 media (one missing). Then call cleanup.
- Expected: Folder is <tmp>/smm-assisted/<targetId>/ with 01.jpg and 03.mp4, and the missing file is reported as 02.png. After cleanup the folder does not exist.
- Command: `npx vitest run tests/unit/assisted/fallback-folder.test.ts -t TC-17`

### TC-18: Unhealthy account blocks start

- Covers: AC-9
- Precondition: Fake browser controller. Accounts with health logged_out and checkpoint. Clipboard stub holds 'sentinel'.
- Steps: Call startAssisted for a scheduled target on each account.
- Expected: No tab opened. Result reasons match. Status still scheduled. Clipboard still 'sentinel'. No folder created.
- Command: `npx vitest run tests/unit/assisted/flow-rules.test.ts -t TC-18`
