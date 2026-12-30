# SOC-14: Phase 3: Post data model and post editor

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-7](SOC-7.md), [SOC-13](SOC-13.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Statuses.** The editor creates drafts only. The other statuses are shown and respected, but nothing sets them until SOC-27.
- **Locks.** While a target is publishing, the post cannot be changed or deleted. After one target is posted, the content is read-only; targets that are not posted can still be removed, and none can be added.
- **Media rules.** More than 10 images, more than one video, or images with video: an error with a fanpage target, otherwise a warning.
- **Order.** Pictures can be dragged or moved with the arrow buttons.

## Description

Data model (migration):
- posts (id, text, link, source manual|llm|excel, created_at, updated_at).
- post_media (post_id, position, media_id). position is 0-based and unique per post. post_id: ON DELETE CASCADE. media_id is nullable, ON DELETE SET NULL. A NULL media_id shows as a 'Deleted media' placeholder. This follows the SOC-13 decision: delete is blocked while any target that is not posted or skipped uses the media. Drafts lose the media after a warning (the SOC-13 media service deletes their post_media rows and closes position gaps). Posted history keeps the row with media_id NULL.
- post_targets (id, post_id, account_id, account_name, status, scheduled_at, plus the columns SOC-27 adds). post_id: ON DELETE CASCADE. Unique (post_id, account_id). account_id is nullable, ON DELETE SET NULL. account_name is a snapshot taken when the target is saved. The review asked for CASCADE here, but this follows the earlier decision for SOC-7: account delete is blocked while the account has scheduled or due targets; its draft targets are deleted; posted history stays with the account name. status defaults to 'draft'. SOC-27 owns the other values (scheduled, due, overdue, publishing, posted, failed, skipped).

Character counting: Unicode code points ([...text].length), not UTF-16 .length. One emoji such as '😀' counts as 1. The counter always shows the count. When at least one Facebook target (fanpage or personal profile) is selected, it shows 'n / 63,206' and turns red above 63,206. The limit applies only when a Facebook target is selected.

Validation (shared validator in main and renderer):
- At least one of text, media or link is needed. Otherwise: 'Add text, media or link'. A link-only post is valid, because Facebook /feed accepts a link alone.
- link, if not empty, must parse with new URL() and have protocol http: or https:. Otherwise: 'Enter a valid http or https link'.
- Media mix: at most 10 images, or exactly 1 video; no images together with a video. Fanpage targets: breaking a rule blocks save ('Up to 10 images', 'Only one video per post', 'Images and video cannot be mixed'). Personal-profile targets only: the same messages show as warnings and save is allowed, because the user posts those by hand. With no targets, the rules are warnings.
- 0 targets is allowed for a draft.

Posts page: a list with one row per post: text preview, media thumbnails, target count, derived status, updated_at, plus 'New post'. Derived status: 0 targets, or all targets draft -> 'Draft'. All targets have the same status -> that status. Otherwise -> 'Mixed' with per-status counts, e.g. 'Mixed: 2 posted, 1 failed'. SOC-33 does not replace this list. It adds a separate 'By target' view (one row per target, status tabs, retry, error log) on the same Posts page, and this per-post list stays the default 'By post' view.

Editor: text with counter, link, media picker from the library (with upload), drag to reorder media, target accounts multi-select.
Tag selector: picking a tag adds its accounts to the current selection (union, never replaces). Removing a tag deselects only accounts that the tag added and that no other selected tag covers and that were not picked by hand. The selection is a snapshot: accounts tagged later are not added. A tag with 0 accounts shows 'No accounts with this tag' and leaves the selection unchanged.

Edit and delete:
- Drafts (all targets draft, or 0 targets): free edit and delete. Delete removes the post, its post_media and its post_targets.
- Any target 'publishing': delete is blocked with 'Publishing in progress, try again later'. Editing content is blocked.
- Any target 'posted': text, link and media are read-only, with the notice 'Already posted to some accounts; content is read-only'. Targets that are not posted or publishing can still be removed.
- Targets scheduled, due, overdue or failed (none publishing or posted): content can be edited. The change applies to all those targets.
- Delete when any target is not draft (and none publishing): a confirm dialog lists the counts per status ('2 scheduled, 1 posted'). It also says posted history for this post will be removed from stats. Confirm deletes the post and all its targets.

## Acceptance criteria

### AC-1

- **Given** the Posts page with seeded accounts and at least 2 images in the library
- **When** the user creates a post with text, a link, 2 images picked in reverse library order and 3 target accounts and clicks 'Save draft'
- **Then** the list shows one row with status 'Draft' and '3 targets'; reopening it shows the same text and link, and post_media positions 0 and 1 hold the 2 images in the picked order

### AC-2

- **Given** the editor with tag 'Food' (2 accounts), tag 'Drinks' (2 accounts, 1 shared with Food), 1 hand-picked untagged account and an empty tag 'Empty'
- **When** the user picks 'Food', then 'Drinks', then removes 'Food', then picks 'Empty'
- **Then** after 'Food' 3 accounts are selected (hand-picked + 2); after 'Drinks' 4; after removing 'Food' 3 (the shared account and the hand-picked one stay); picking 'Empty' shows 'No accounts with this tag' and the selection stays at 3

### AC-3

- **Given** the editor
- **When** save is clicked with (a) empty text, no media, no link, (b) only a link 'https://example.com', (c) text plus link 'example dot com' or 'ftp://x.com'
- **Then** (a) save is blocked with 'Add text, media or link'; (b) the draft saves; (c) save is blocked with 'Enter a valid http or https link'

### AC-4

- **Given** text whose code point count is 63,207 (including emoji) and a Facebook target
- **When** save is clicked
- **Then** save is blocked and the counter shows red '63,207 / 63,206'; with 63,206 code points made of 1 emoji (2 UTF-16 units) plus 63,205 letters, save succeeds; with no Facebook target, 63,207 code points save and the counter shows '63,207' without a limit

### AC-5

- **Given** a saved draft
- **When** the user edits the text and saves, restarts the app, then deletes the post
- **Then** the edited text is shown after restart; after delete the posts, post_media and post_targets rows for that post are gone

### AC-6

- **Given** posts whose targets have these statuses: none; all draft; all scheduled; 2 posted + 1 failed
- **When** the Posts list loads
- **Then** they show 'Draft', 'Draft', 'Scheduled' and 'Mixed: 2 posted, 1 failed'

### AC-7

- **Given** a post with a fanpage target
- **When** it has 11 images, or 2 videos, or 1 image and 1 video
- **Then** save is blocked with 'Up to 10 images', 'Only one video per post' or 'Images and video cannot be mixed'; with only personal-profile targets, the same messages show as warnings and save succeeds; 10 images or 1 video alone save fine

### AC-8

- **Given** posts with targets in non-draft states
- **When** the user edits or deletes them
- **Then** a post with a 'publishing' target cannot be deleted ('Publishing in progress, try again later') and its content cannot be edited; a post with a 'posted' target has read-only text, link and media but its non-posted targets can be removed; a post with only scheduled/failed targets can be edited; deleting a post with any non-draft target needs confirmation in a dialog that lists counts per status

### AC-9

- **Given** a post with a draft target and a posted target, and a post_media row
- **When** an account is deleted through the database, or a media row is deleted
- **Then** post_targets.account_id becomes NULL and account_name is kept; post_media.media_id becomes NULL and the post shows a 'Deleted media' placeholder; deleting the post removes its post_media and post_targets rows; inserting the same account twice for one post fails

## Test cases

### TC-1: Create draft with text, link, ordered media and 3 targets

- Covers: AC-1
- Precondition: Electron app with a temp DB seeded with 4 accounts and 3 library images (A, B, C in library order)
- Steps: Click 'New post'; type text; enter link https://example.com; pick image C then image B; select 3 accounts; click 'Save draft'; screenshot the list; reopen the post; read post_media and post_targets through the test IPC helper
- Expected: The list row shows 'Draft' and '3 targets'; the reopened editor shows the same text and link; post_media position 0 = C and position 1 = B; 3 post_targets rows with status 'draft'
- Command: `npx playwright test tests/e2e/post-editor.spec.ts -g TC-1`

### TC-2: Tag selector union, removal, snapshot and empty tag

- Covers: AC-2
- Precondition: Seeded tags: Food (acc1, acc2), Drinks (acc2, acc3), Empty (no accounts); untagged acc4
- Steps: Pick acc4 by hand; pick tag Food; pick tag Drinks; remove tag Food; pick tag Empty; screenshot after each step; then tag acc5 with Food in the DB and check the selection
- Expected: Selections: {acc4,acc1,acc2} -> {acc4,acc1,acc2,acc3} -> {acc4,acc2,acc3}; 'No accounts with this tag' shown for Empty and the selection is unchanged; acc5 is not added
- Command: `npx playwright test tests/e2e/post-editor.spec.ts -g TC-2`

### TC-3: Validator: empty post, link-only and invalid link

- Covers: AC-3
- Precondition: Post validator module
- Steps: Validate: {} ; {link:'https://example.com'} ; {link:'http://a.b/c?d=1'} ; {text:'hi', link:'example dot com'} ; {text:'hi', link:'ftp://x.com'} ; {text:'hi', link:''}
- Expected: Error 'Add text, media or link'; valid; valid; error 'Enter a valid http or https link'; same error; valid
- Command: `npx vitest run tests/unit/posts/post-validation.test.ts -t TC-3`

### TC-4: Validator: code point length and Facebook-only limit

- Covers: AC-4
- Precondition: Post validator module and countChars helper
- Steps: countChars('😀a') ; validate with a fanpage target: 63,206 letters; 63,207 letters; '😀' + 63,205 letters (UTF-16 length 63,207); '😀' + 63,206 letters; validate 63,207 letters with no targets
- Expected: 2; ok; error; ok; error; ok (no limit without a Facebook target)
- Command: `npx vitest run tests/unit/posts/post-validation.test.ts -t TC-4`

### TC-5: Edit persists after reopening the DB; delete cascades

- Covers: AC-5
- Precondition: Temp DB file with a draft that has 2 media and 2 targets
- Steps: Update the text; close and reopen the DB; read the post; delete it; count post_media and post_targets rows for its id
- Expected: The new text is read back after reopening; after delete, 0 rows in posts, post_media and post_targets for that id
- Command: `npx vitest run tests/unit/posts/posts-repo.test.ts -t TC-5`

### TC-6: Editor UI blocks save and shows red counter

- Covers: AC-3, AC-4
- Precondition: Electron app with a temp DB and 1 fanpage account
- Steps: Open 'New post'; click 'Save draft' with everything empty; screenshot; enter link 'ftp://x.com' and text 'hi'; click save; screenshot; clear link; paste 63,207 letters and select the fanpage; click save; screenshot the counter; unselect the fanpage; click save
- Expected: 'Add text, media or link' is shown and no post is created; 'Enter a valid http or https link' is shown; the counter text is '63,207 / 63,206' with the error color and no post is created; with no target the counter shows '63,207' and the draft saves
- Command: `npx playwright test tests/e2e/post-editor.spec.ts -g TC-6`

### TC-7: Derived post status

- Covers: AC-6
- Precondition: deriveStatus function
- Steps: Call it with: []; [draft, draft]; [scheduled, scheduled]; [posted, posted, failed]
- Expected: 'Draft'; 'Draft'; 'Scheduled'; 'Mixed' with counts {posted:2, failed:1} rendered as 'Mixed: 2 posted, 1 failed'
- Command: `npx vitest run tests/unit/posts/post-status.test.ts -t TC-7`

### TC-8: Media mix rules

- Covers: AC-7
- Precondition: Post validator module
- Steps: With a fanpage target validate: 10 images; 11 images; 1 video; 2 videos; 1 image + 1 video. Repeat the failing cases with only a personal-profile target
- Expected: Fanpage: ok; error 'Up to 10 images'; ok; error 'Only one video per post'; error 'Images and video cannot be mixed'. Personal-only: same messages as warnings, valid=true
- Command: `npx vitest run tests/unit/posts/post-validation.test.ts -t TC-8`

### TC-9: Edit and delete locks for non-draft posts

- Covers: AC-8
- Precondition: Temp DB with posts: P1 (publishing + draft targets), P2 (posted + scheduled), P3 (scheduled + failed)
- Steps: Call posts service: delete P1; update P1 text; update P2 text; remove P2's scheduled target; update P3 text; getDeleteImpact(P2); delete P2 with confirmed=false then confirmed=true
- Expected: Delete P1 fails 'Publishing in progress, try again later'; update P1 fails; update P2 text fails 'Already posted to some accounts; content is read-only'; removing P2's scheduled target works; P3 update works; impact = {posted:1}; delete without confirmation fails, with confirmation removes P2 and its targets
- Command: `npx vitest run tests/unit/posts/posts-service.test.ts -t TC-9`

### TC-10: Foreign key rules for accounts and media

- Covers: AC-9
- Precondition: Temp DB with migrations applied and foreign_keys ON; a post with targets for acc1 (posted) and acc2 (draft) and post_media pointing to media M
- Steps: Delete row acc1 from accounts; delete media M; read post_targets and post_media; insert a second target for acc2 on the same post; delete the post
- Expected: acc1 target has account_id NULL and account_name kept; post_media.media_id is NULL and the list item reports a 'Deleted media' placeholder; the duplicate insert throws a UNIQUE error; after post delete 0 related rows remain
- Command: `npx vitest run tests/unit/posts/posts-repo.test.ts -t TC-10`
