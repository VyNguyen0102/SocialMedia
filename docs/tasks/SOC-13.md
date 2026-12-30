# SOC-13: Phase 4: Media library with image upload

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-4](SOC-4.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **No `name_normalized` column.** Search ignores accents in the UI instead.
- **Imports and deletes run one after another**, so the same file is never stored twice.
- **Media usage.** Other features register one provider: `getUsage(mediaId)` returns the targets that block a deletion and the drafts that need a confirmation; `release(media)` runs inside the deletion.
- **Thumbnails.** Small images are not enlarged. A 300x150 GIF gets a 300x150 thumbnail; AC-10 expects 320x160, which contradicts the rule against enlarging.
- **Protocol.** `media:` serves only names of the form `<sha256>.<ext>`.

## Description

Local media library for images (video rows are added by later tasks). Built early because the post editor depends on it.

Schema (table media):
- id, kind (image|video), file_path, sha256 (UNIQUE index), mime, width, height, duration (null for images), size (bytes), source (upload|generated|edited), prompt (null for uploads), parent_id (nullable FK to media.id, ON DELETE SET NULL), original_name, name_normalized, created_at.
- file_path is stored RELATIVE to userData/media (e.g. "<sha256>.png"), never absolute, so a backup restored on another machine or OS (SOC-35) still resolves.
- Thumbnail path is a fixed rule, not a column: userData/media/thumbs/<sha256>.webp.
- original_name: uploads = the original file name (e.g. "beach.jpg"); generated = slug of the first 40 chars of the prompt + extension (e.g. "a-cat-on-a-sofa.png"); edited = "<parent original_name without ext> (<preset>)" + extension (e.g. "beach (Instagram 4:5).jpg").
- name_normalized: original_name after Unicode NFD, combining marks removed, đ/Đ mapped to d, lowercased. Computed in the service on insert.

Upload (button or drag-and-drop; several files at once):
- Each file is processed on its own, in this order: (1) fs.stat size check before any decode: size > 30*1024*1024 = 31,457,280 bytes -> "File larger than 30 MB" (exactly 31,457,280 is accepted). (2) Content detection by magic bytes: recognised image format outside jpeg/png/webp/gif (e.g. bmp, tiff) -> "Unsupported format"; no recognised image signature (e.g. a .txt renamed .jpg) -> "Invalid image file". The file extension is ignored. (3) sharp metadata + decode; failure (truncated/corrupt) -> "Invalid image file".
- Stored extension comes from the detected format: jpeg -> .jpg, png -> .png, webp -> .webp, gif -> .gif.
- Dimensions use EXIF orientation (sharp .rotate()), so a portrait phone photo reports portrait width/height. Animated GIFs: width/height of one frame, thumbnail from the first frame.
- Thumbnail: WebP, longest side 320 px, no upscaling (fit inside, withoutEnlargement).
- Copy: write to a temp file inside userData/media/.tmp, then rename to <sha256>.<ext>; then thumbnail; then DB insert. If any step fails, the temp file, the final file, the thumbnail and the row created by this attempt are removed. Rejected files leave no row and no file.
- Duplicates: same sha256 (any file name) returns {item: existing, duplicate: true}; no new row or file. Two concurrent imports of the same bytes rely on the UNIQUE index: the loser returns the winner as duplicate and removes its own temp file.
- After a batch, a summary shows "N added, N duplicate, N rejected" and lists each rejected file name with its reason. Duplicates are highlighted in the grid and scrolled into view.
- The UI uses a hidden <input type=file multiple data-testid="media-file-input"> behind the Upload button; drag-and-drop feeds the same handler. E2E tests use setInputFiles on that input.

Serving files: the renderer is sandboxed with contextIsolation (SOC-1) and cannot load file:// URLs. Main registers a privileged custom protocol media:// with two routes: media://file/<relative file_path> and media://thumb/<sha256>. The resolved path must stay inside userData/media (after path.resolve and realpath); anything else (e.g. "..", absolute paths, encoded traversal, symlinks out) returns 403 with no body.

Media page: grid of thumbnails (name, W×H, size), filter by kind (all/image/video) and source (all/upload/generated/edited), search box, details panel (all metadata, prompt, parent link), delete. Empty library shows an empty state with text "No media yet" and an Upload button.

Search: matches the query against name_normalized as a substring, after the same normalization is applied to the query. Unicode case-insensitive and accent-insensitive. LIKE wildcards in the query (% and _) are escaped. Example: "ca phe" and "CA PHÊ" match "Cà Phê.jpg"; "cafe" matches "Café.jpg".

Delete and usage. This task defines an interface that SOC-14 implements; until then a no-op provider (no usages) is registered:
interface MediaUsageProvider {
  getUsages(mediaId): Array<{postId, postTitle, targetId, accountName, status, scope: 'post'|'override'}>;
  detachFromDrafts(mediaId): void;            // removes the media from draft posts and per-account overrides (SOC-18)
  tombstoneInHistory(mediaId, snapshot: {originalName, kind}): void; // posted/skipped targets show a 'Deleted media' placeholder
}
Rules:
- Blocking: any usage whose target status is not posted and not skipped, and the post is not a draft (scheduled, publishing, due, overdue, failed). Delete is refused; the message lists every blocking usage as "<post title> – <account> (<status>)". Nothing changes.
- Drafts: if the only non-history usages are draft posts or draft overrides, the service returns {needsConfirm: true, drafts:[...]}; the UI shows a warning listing the drafts. On confirm, detachFromDrafts runs and the media is deleted. On cancel nothing changes.
- History: usages by posted or skipped targets do not block. tombstoneInHistory stores the snapshot, so the post history shows "Deleted media: <original_name>".
- Deleting removes the row, the file and the thumbnail inside one DB transaction (files are removed after commit). Child items (parent_id = deleted id) are kept with parent_id set to null.

## Workflow

Upload has validation branches, a multi-step copy with rollback on failure and concurrent dedup. Delete branches on usage status (blocked, confirm for drafts, tombstone history).

```mermaid
flowchart TD
  U[File selected or dropped] --> S{size > 31,457,280 B?}
  S -- yes --> R1[Reject: File larger than 30 MB]
  S -- no --> M{magic bytes}
  M -- other image format --> R2[Reject: Unsupported format]
  M -- no image signature --> R3[Reject: Invalid image file]
  M -- jpeg/png/webp/gif --> D{sharp decode ok?}
  D -- no --> R3
  D -- yes --> H[sha256]
  H --> E{sha256 exists?}
  E -- yes --> DUP[Return existing, duplicate=true, highlight]
  E -- no --> C[Temp copy, rename, thumbnail, insert row]
  C -- unique conflict --> CL1[Remove own temp] --> DUP
  C -- other failure --> CL2[Remove temp, file, thumb, row] --> R4[Reject: error]
  C -- ok --> ADD[Added]
  R1 & R2 & R3 & R4 & DUP & ADD --> SUM[Batch summary]

  X[Delete clicked] --> G[getUsages]
  G --> B{active non-draft target not posted/skipped?}
  B -- yes --> BL[Blocked, list posts]
  B -- no --> DR{draft usages?}
  DR -- yes --> W{User confirms warning?}
  W -- no --> N[No change]
  W -- yes --> DT[detachFromDrafts]
  DR -- no --> HI
  DT --> HI{posted/skipped usages?}
  HI -- yes --> TB[tombstoneInHistory]
  HI -- no --> DEL
  TB --> DEL[Delete row, file, thumb; children parent_id=null]
```

## Acceptance criteria

### AC-1

- **Given** an empty library and a 2 MB PNG fixture of 1600×1200 named 'beach.png'
- **When** it is uploaded
- **Then** userData/media/<sha256>.png exists with the same sha256 as the fixture, userData/media/thumbs/<sha256>.webp exists with longest side 320 px, the row has file_path '<sha256>.png' (relative), original_name 'beach.png', source 'upload', width 1600, height 1200 and size equal to the fixture bytes, and the grid shows 'beach.png', '1600×1200' and the size

### AC-2

- **Given** 'beach.png' already in the library
- **When** the same bytes are uploaded again as 'beach.png' and as 'copy-of-beach.png'
- **Then** each import returns {item: the existing item, duplicate: true}, the row count and file count do not change, and in the UI the existing item gets the highlighted state and is scrolled into view

### AC-3

- **Given** a .bmp file, a JPG of 31,457,281 bytes, a .txt file renamed to .jpg and a JPG of exactly 31,457,280 bytes
- **When** each is uploaded
- **Then** the BMP is rejected with 'Unsupported format', the 31,457,281-byte JPG with 'File larger than 30 MB', the renamed .txt with 'Invalid image file'; for these three no row and no file (including temp and thumbnail) remains; the 31,457,280-byte JPG is accepted

### AC-4

- **Given** an image used by a non-draft post target with status scheduled, publishing, due, overdue or failed
- **When** delete is requested
- **Then** deletion is refused, the message lists each blocking usage as '<post title> – <account> (<status>)', and the row, file and thumbnail are unchanged

### AC-5

- **Given** an image used only by a draft post and a draft per-account override
- **When** delete is requested
- **Then** a warning lists both drafts; on Cancel nothing changes; on Confirm the image is removed from the draft and the override (detachFromDrafts called once), and the row, file and thumbnail are deleted

### AC-6

- **Given** an image used only by targets with status posted or skipped
- **When** delete is requested
- **Then** deletion is not blocked, tombstoneInHistory is called with {originalName, kind}, and the row, file and thumbnail are deleted

### AC-7

- **Given** an unused image that is the parent of an edited item
- **When** it is deleted
- **Then** its row, file and thumbnail are removed, and the edited item still exists with parent_id null

### AC-8

- **Given** a seeded library of 20 items: 4 generated named 'cat-1.png'..'cat-4.png', 4 uploaded named 'cat-5.png'..'cat-8.png', 6 generated named 'dog-1.png'..'dog-6.png', 1 generated named 'Cát.png', 5 uploaded named 'sea-1.png'..'sea-5.png'
- **When** the user selects source 'generated' and searches 'cat'
- **Then** exactly 5 items are visible: cat-1.png, cat-2.png, cat-3.png, cat-4.png and Cát.png

### AC-9

- **Given** items named 'Cà Phê.jpg', 'Café.jpg', 'Đà Lạt.png' and 'tea.png'
- **When** the user searches 'ca phe', 'CA PHÊ', 'cafe', 'da lat', and '%'
- **Then** 'ca phe' and 'CA PHÊ' return only 'Cà Phê.jpg'; 'cafe' returns only 'Café.jpg'; 'da lat' returns only 'Đà Lạt.png'; '%' returns no items

### AC-10

- **Given** a 4000×3000 JPEG with EXIF orientation 6, a 200×100 PNG and a 3-frame animated GIF of 300×150 per frame
- **When** each is uploaded
- **Then** the JPEG is stored with width 3000, height 4000 and a 240×320 thumbnail; the PNG keeps a 200×100 thumbnail (no upscaling); the GIF is stored with width 300, height 150 and a 320×160 thumbnail from the first frame; extensions come from the detected format (a JPEG named 'photo.jpeg' or 'photo.png' is stored as .jpg)

### AC-11

- **Given** 5 files dropped at once: 2 new valid images, 1 duplicate of an existing item, 1 .bmp and 1 file of 31,457,281 bytes
- **When** the batch finishes
- **Then** the summary shows '2 added, 1 duplicate, 2 rejected' and lists the .bmp with 'Unsupported format' and the large file with 'File larger than 30 MB'; the grid has 2 more items

### AC-12

- **Given** an empty library
- **When** the Media page opens
- **Then** the text 'No media yet' and an Upload button are shown, and clicking Upload opens the file input

### AC-13

- **Given** an import where the DB insert throws after the file was copied, an import where thumbnail generation throws, and two concurrent imports of the same new bytes
- **When** they run
- **Then** the first two leave no row, no file, no thumbnail and no temp file; the concurrent pair leaves exactly 1 row and 1 file, one result has duplicate false and the other duplicate true with the same id

### AC-14

- **Given** the media:// protocol registered in main
- **When** the renderer requests media://thumb/<sha256> of an existing item, media://file/<file_path>, media://file/../app.db, media://file/%2e%2e%2fapp.db and an absolute path
- **Then** the first two return 200 with the file bytes; the traversal and absolute requests return 403 with an empty body

### AC-15

- **Given** a migrated database
- **When** the schema and naming rules are checked
- **Then** media has the listed columns, a UNIQUE index on sha256 and parent_id FK ON DELETE SET NULL; file_path resolves under the current userData/media when userData changes; a generated item with prompt 'A cat on a sofa, warm light' gets original_name 'a-cat-on-a-sofa-warm-light.png'; an edited child of 'beach.jpg' with preset 'Instagram 4:5' gets 'beach (Instagram 4:5).jpg'

## Test cases

### TC-1: Upload image copies file, creates thumbnail, shows metadata

- Covers: AC-1
- Precondition: App launched with a temp userData folder; empty library; fixture beach.png (2 MB, 1600×1200)
- Steps: Open Media page. setInputFiles on [data-testid=media-file-input] with the fixture. Wait for the grid item. Read the file system of the temp userData. Save screenshot to the evidence folder.
- Expected: <sha256>.png exists and its sha256 equals the fixture's; thumbs/<sha256>.webp exists with longest side 320; grid item shows 'beach.png', '1600×1200' and the size; the row's file_path is '<sha256>.png'
- Command: `npx playwright test tests/e2e/media.spec.ts -g TC-1`

### TC-2: Deduplicate same bytes under same and different name

- Covers: AC-2
- Precondition: Temp media dir and in-memory DB; fixture beach.png imported once
- Steps: Import beach.png again via the service; import the same bytes as copy-of-beach.png. Count rows and files.
- Expected: Both results are {item.id = first id, duplicate: true}; 1 row; 1 media file; 1 thumbnail
- Command: `npx vitest run tests/unit/media/media-service.test.ts -t TC-2`

### TC-3: Reject unsupported, oversize and fake images; accept 30 MB boundary

- Covers: AC-3
- Precondition: Temp media dir; fixture .bmp; generated JPGs of 31,457,281 and 31,457,280 bytes; a text file renamed fake.jpg
- Steps: Import each file via the service. List rows and all files under the media dir (including .tmp and thumbs).
- Expected: Errors are exactly 'Unsupported format', 'File larger than 30 MB' and 'Invalid image file'; no row or file for those three; the 31,457,280-byte JPG is imported
- Command: `npx vitest run tests/unit/media/media-service.test.ts -t TC-3`

### TC-4: Delete blocked for each active status

- Covers: AC-4
- Precondition: Imported image; fake MediaUsageProvider returning one usage per status: scheduled, publishing, due, overdue, failed
- Steps: For each status call delete. Then check row, file and thumbnail.
- Expected: Each call is refused; message contains '<post title> – <account> (<status>)' for the usage; row, file and thumbnail still exist; detachFromDrafts and tombstoneInHistory are not called
- Command: `npx vitest run tests/unit/media/media-service.test.ts -t TC-4`

### TC-5: Filter by source and search

- Covers: AC-8
- Precondition: App launched with the 20-item seed from AC-8
- Steps: Open Media page. Select source 'generated'. Type 'cat' in search. Read visible item names. Save screenshot.
- Expected: Exactly 5 visible items: cat-1.png, cat-2.png, cat-3.png, cat-4.png, Cát.png
- Command: `npx playwright test tests/e2e/media.spec.ts -g TC-5`

### TC-6: Duplicate upload highlights existing item

- Covers: AC-2
- Precondition: App launched; library with beach.png plus 30 other items so it is off-screen
- Steps: setInputFiles with the same bytes named copy-of-beach.png. Save screenshot.
- Expected: Grid count unchanged; summary shows '0 added, 1 duplicate, 0 rejected'; beach.png item has the highlighted state and is in the viewport
- Command: `npx playwright test tests/e2e/media.spec.ts -g TC-6`

### TC-7: Delete used only by drafts needs confirmation

- Covers: AC-5
- Precondition: Imported image; fake provider returns a draft post usage and a draft override usage
- Steps: Call delete without confirm; then delete with confirm=false (cancel); then delete with confirm=true.
- Expected: First call returns {needsConfirm: true, drafts: 2 entries}; cancel leaves row and files; confirm calls detachFromDrafts once and removes row, file and thumbnail
- Command: `npx vitest run tests/unit/media/media-service.test.ts -t TC-7`

### TC-8: Posted history keeps placeholder

- Covers: AC-6
- Precondition: Imported image 'beach.png'; fake provider returns usages with status posted and skipped
- Steps: Call delete.
- Expected: Not blocked; tombstoneInHistory called with {originalName: 'beach.png', kind: 'image'}; row, file and thumbnail removed
- Command: `npx vitest run tests/unit/media/media-service.test.ts -t TC-8`

### TC-9: Delete unused parent keeps child

- Covers: AC-7
- Precondition: Imported image P; edited item C with parent_id = P; no-op provider
- Steps: Delete P.
- Expected: P row, file and thumbnail removed; C exists with parent_id null and its file intact
- Command: `npx vitest run tests/unit/media/media-service.test.ts -t TC-9`

### TC-10: Accent- and case-insensitive search

- Covers: AC-9
- Precondition: In-memory DB with items 'Cà Phê.jpg', 'Café.jpg', 'Đà Lạt.png', 'tea.png'
- Steps: Search 'ca phe', 'CA PHÊ', 'cafe', 'da lat', '%'.
- Expected: Results exactly as in AC-9
- Command: `npx vitest run tests/unit/media/media-search.test.ts -t TC-10`

### TC-11: EXIF orientation, no upscale, GIF first frame, extension from content

- Covers: AC-10
- Precondition: Fixtures: 4000×3000 JPEG with EXIF orientation 6; 200×100 PNG; 3-frame GIF 300×150; a JPEG named photo.png
- Steps: Import each via the service; read row values and thumbnail dimensions with sharp.
- Expected: JPEG 3000×4000 with 240×320 thumb; PNG thumb 200×100; GIF 300×150 with 320×160 thumb from frame 1; photo.png stored as <sha256>.jpg with mime image/jpeg
- Command: `npx vitest run tests/unit/media/image-probe.test.ts -t TC-11`

### TC-12: Batch upload summary

- Covers: AC-11
- Precondition: App launched; library with one existing item
- Steps: setInputFiles with 5 files: 2 new, 1 duplicate, 1 .bmp, 1 of 31,457,281 bytes. Save screenshot of the summary.
- Expected: Summary '2 added, 1 duplicate, 2 rejected' with both rejected names and reasons; grid has 2 more items
- Command: `npx playwright test tests/e2e/media.spec.ts -g TC-12`

### TC-13: Empty state

- Covers: AC-12
- Precondition: App launched with empty library
- Steps: Open Media page. Save screenshot. Click Upload and check the file input is triggered (filechooser event).
- Expected: 'No media yet' and Upload button visible; filechooser event fires
- Command: `npx playwright test tests/e2e/media.spec.ts -g TC-13`

### TC-14: Cleanup on failure and concurrent dedup

- Covers: AC-13
- Precondition: Temp media dir; repo insert stubbed to throw once; thumbnail generator stubbed to throw once
- Steps: Run the failing imports; then run two imports of the same new bytes with Promise.all. List rows and files.
- Expected: Failed imports leave no row, file, thumbnail or .tmp file; concurrent pair leaves 1 row and 1 file, results have duplicate false and true with the same id
- Command: `npx vitest run tests/unit/media/media-service.test.ts -t TC-14`

### TC-15: media:// protocol serves only the media folder

- Covers: AC-14
- Precondition: Protocol handler created with a temp media dir containing one item and an app.db one level up
- Steps: Call the handler with the five URLs from AC-14.
- Expected: First two return 200 with matching bytes; the three traversal/absolute requests return 403 with empty body
- Command: `npx vitest run tests/unit/media/media-protocol.test.ts -t TC-15`

### TC-16: Schema, relative paths and derived names

- Covers: AC-15
- Precondition: Fresh DB migrated to latest
- Steps: Inspect PRAGMA table_info, index_list and foreign_key_list for media. Import an item, then resolve its path with a different userData root. Derive names for the generated and edited examples.
- Expected: Columns, UNIQUE sha256 and FK ON DELETE SET NULL present; path resolves under the new root; names are 'a-cat-on-a-sofa-warm-light.png' and 'beach (Instagram 4:5).jpg'
- Command: `npx vitest run tests/unit/media/media-schema.test.ts -t TC-16`
