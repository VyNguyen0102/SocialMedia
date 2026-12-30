# SOC-23: Phase 4: Crop and resize images per platform

- Status: Done
- Depends on: [SOC-13](SOC-13.md)
- Spec: v2 (draft)

## Implementation notes

- Done as described, from the media library.

## Description

Crop editor built with react-image-crop (aspect lock via the `aspect` prop; Free = no aspect, free resize). No zoom: the user moves and resizes the crop box.

Presets live in one config file (src/shared/media/crop-presets.ts): Facebook square 1080x1080, portrait 1080x1350, landscape 1200x630, story 1080x1920; Instagram square 1080x1080, portrait 1080x1350, landscape 1080x566; Threads portrait 1080x1350; Free (no fixed size). When a preset is selected, the crop box starts as the largest centered region with the preset ratio.

Coordinates: the editor shows the image auto-oriented by EXIF. Crop coordinates sent to the main process are in oriented source pixels (natural size after EXIF rotation). Rounding: left, top, width and height are each Math.round()ed, then clamped to the image bounds.

Main-process crop service (sharp): sharp(input).rotate() (auto-orient) -> extract(region) -> for a preset, resize to exactly preset width x height (fit 'fill'; the ratio already matches); for Free, no resize (output = region size). Output format: JPEG -> JPEG quality 90; PNG -> PNG (alpha kept); WebP -> WebP quality 90 (alpha kept); GIF -> PNG. Metadata (EXIF, including orientation) is not written to the output. The result is saved as a new media item through the SOC-13 media service, with source='edited', parent_id = source item id, and width, height, mime and sha256 of the output file. The original file and its DB row are never changed.

Animated GIF/WebP: only the first frame is cropped (sharp default, no animated:true). The editor shows the notice 'Only the first frame will be kept' before saving. Animated WebP -> static WebP; animated GIF -> PNG.

Database: new migration adds media.parent_id INTEGER NULL REFERENCES media(id) ON DELETE SET NULL. Deleting a parent keeps the edited child; its parent_id becomes NULL.

Dedup: if the output sha256 matches an existing media item, SOC-13 dedup applies: no new file or row is created, the existing item is returned as-is (its parent_id and source are not changed), and the service returns reused=true. The UI shows the toast 'Identical image already in library' and uses that item.

Upscale warning: shown when the selected crop region (in oriented source pixels) has width < preset width or height < preset height. It updates live while the box is moved or resized. Saving is still allowed. Never shown for Free.

Entry points: (1) Media library details panel, 'Crop' button: the new item is added to the library and selected. (2) Post editor, 'Crop' on an attached image: the new item replaces that attachment in this post only (same position); the original stays in the library and in other posts.

Errors: a region with width or height < 1 after rounding, a region fully outside the image, or a missing source file returns an error; no file and no row are created; the editor shows the error and stays open.

## Acceptance criteria

### AC-1

- **Given** a 3000x2000 JPEG media item
- **When** the 'Facebook portrait' preset is applied and saved
- **Then** a new item of exactly 1080x1350 is created with source='edited' and parent_id = original id, and the original file's sha256 and its DB row are identical before and after

### AC-2

- **Given** a 1200x800 PNG and the Free preset
- **When** the region {x:100.4, y:50.6, width:500.4, height:299.6} is cropped
- **Then** the output is exactly 500x300 (each value Math.round()ed, then clamped to image bounds)

### AC-3

- **Given** a JPEG with EXIF orientation 6 (stored 400x300, displayed 300x400)
- **When** the region {x:0, y:0, width:300, height:200} in oriented pixels is cropped with Free
- **Then** the output is 300x200, shows the oriented top half of the image, and has no EXIF orientation tag

### AC-4

- **Given** sources in JPEG, PNG with alpha, WebP and static GIF
- **When** each is cropped
- **Then** output is JPEG q90, PNG with alpha, WebP with alpha, and PNG respectively; no EXIF metadata is written; the new row's width, height, mime and sha256 match the output file

### AC-5

- **Given** an animated GIF or animated WebP
- **When** it is opened in the crop editor and saved
- **Then** the notice 'Only the first frame will be kept' is visible before saving, and the output has exactly 1 frame (GIF -> PNG, WebP -> WebP)

### AC-6

- **Given** the database after migrations
- **When** a parent item with an edited child is deleted
- **Then** media.parent_id exists as an FK to media.id, the child row and file still exist, and the child's parent_id is NULL

### AC-7

- **Given** an edited item already created from a crop
- **When** the same source, preset and region are cropped again
- **Then** no new row or file is created, the existing item is returned unchanged (same id, parent_id, source) with reused=true, and the UI shows 'Identical image already in library'

### AC-8

- **Given** a selected preset
- **When** the crop region in oriented source pixels has width < preset width or height < preset height
- **Then** the warning 'Image will be upscaled' is shown, it appears and disappears live as the box changes, and Save stays enabled; it is never shown for Free

### AC-9

- **Given** the crop editor
- **When** a preset is selected and a box handle is dragged
- **Then** the box width/height ratio equals the preset ratio within 0.01 before and after the drag; with Free the ratio can change

### AC-10

- **Given** an image shown in the Media details panel or attached in the post editor
- **When** 'Crop' is clicked and the crop is saved
- **Then** from the Media panel the new item is added to the library and selected; from the post editor the new item replaces that attachment at the same position in this post only, and the original stays in the library

### AC-11

- **Given** an invalid crop request (width or height < 1 after rounding, region fully outside the image, or missing source file)
- **When** the crop service runs
- **Then** it returns an error, no file and no row are created, and the editor stays open showing the error

## Test cases

### TC-1: Preset output size and original unchanged

- Covers: AC-1
- Precondition: Fixture 3000x2000 JPEG imported as a media item
- Steps: Record original file sha256 and DB row. Run crop service with 'Facebook portrait' preset and the default centered region. Re-read original file and row.
- Expected: New item 1080x1350, source='edited', parent_id = original id. Original sha256 and DB row identical to before.
- Command: `npx vitest run tests/unit/media/crop.test.ts -t TC-1`

### TC-2: Free crop with fractional region

- Covers: AC-2
- Precondition: Fixture 1200x800 PNG imported
- Steps: Run crop service with Free and region {x:100.4, y:50.6, width:500.4, height:299.6}
- Expected: Output exactly 500x300; extract called with left=100, top=51
- Command: `npx vitest run tests/unit/media/crop.test.ts -t TC-2`

### TC-3: EXIF orientation 6 is auto-oriented

- Covers: AC-3
- Precondition: Fixture JPEG stored 400x300 with EXIF orientation 6; oriented top half is red, bottom half blue
- Steps: Crop Free region {x:0, y:0, width:300, height:200}; read output metadata and center pixel
- Expected: Output 300x200, center pixel red (within tolerance), no orientation tag in output
- Command: `npx vitest run tests/unit/media/crop.test.ts -t TC-3`

### TC-4: Output format, quality and recorded metadata

- Covers: AC-4
- Precondition: Fixtures: JPEG with EXIF, PNG with alpha, WebP with alpha, static GIF
- Steps: Crop each with a 1080x1080 preset; inspect output with sharp metadata and the DB row
- Expected: JPEG->image/jpeg (q90 passed to encoder), PNG->image/png hasAlpha, WebP->image/webp hasAlpha, GIF->image/png; no exif in outputs; row width/height/mime/sha256 match the file
- Command: `npx vitest run tests/unit/media/crop.test.ts -t TC-4`

### TC-5: Animated sources keep first frame only

- Covers: AC-5
- Precondition: Fixtures: 3-frame animated GIF and 3-frame animated WebP
- Steps: Crop each with Free
- Expected: GIF output is PNG with pages=1; WebP output is WebP with pages=1; service result has firstFrameOnly=true
- Command: `npx vitest run tests/unit/media/crop.test.ts -t TC-5`

### TC-6: parent_id migration and ON DELETE SET NULL

- Covers: AC-6
- Precondition: Fresh database with all migrations applied
- Steps: Check PRAGMA foreign_key_list(media) for parent_id -> media.id; create parent and edited child; delete parent via media service
- Expected: FK exists with on_delete SET NULL; child row and file exist; child parent_id is NULL
- Command: `npx vitest run tests/unit/media/media-parent.test.ts -t TC-6`

### TC-7: Dedup returns existing item unchanged

- Covers: AC-7
- Precondition: Fixture PNG imported; one crop already saved
- Steps: Run the same crop again; count media rows and files
- Expected: Same item id returned with reused=true; row count and file count unchanged; parent_id and source of existing item unchanged
- Command: `npx vitest run tests/unit/media/crop.test.ts -t TC-7`

### TC-8: Invalid crop requests are rejected

- Covers: AC-11
- Precondition: Fixture 1200x800 PNG imported
- Steps: Call crop with region width 0.4; with region at x=5000; with a source whose file was removed
- Expected: Each returns an error; media row count and media folder file count unchanged
- Command: `npx vitest run tests/unit/media/crop.test.ts -t TC-8`

### TC-9: Upscale rule uses crop region

- Covers: AC-8
- Precondition: Upscale helper from the presets config
- Steps: Evaluate: 3000x2000 source, Facebook portrait, region 600x750; region 1080x1350; region 1600x2000; 800x800 source, square, region 800x800; Free with region 100x100
- Expected: true, false, false, true, false
- Command: `npx vitest run tests/unit/media/crop-presets.test.ts -t TC-9`

### TC-10: Upscale warning on small image

- Covers: AC-8
- Precondition: 800x800 image in library
- Steps: Open Media details > Crop, choose Facebook square 1080x1080, screenshot
- Expected: Locator with text 'Image will be upscaled' is visible; Save button enabled
- Command: `npx playwright test tests/e2e/crop.spec.ts -g TC-10`

### TC-11: Upscale warning updates live when region shrinks

- Covers: AC-8
- Precondition: 3000x2000 image in library
- Steps: Open Crop, choose Facebook portrait (default region 1600x2000), screenshot; drag a corner handle inward until the region is below 1080 wide, screenshot; drag back out, screenshot
- Expected: Warning hidden, then visible, then hidden; Save enabled throughout
- Command: `npx playwright test tests/e2e/crop.spec.ts -g TC-11`

### TC-12: Aspect ratio locked by preset

- Covers: AC-9
- Precondition: Crop editor open on a 3000x2000 image
- Steps: Select Facebook story; read crop selection bounding box; drag bottom-right handle by (-200, -50); read box again; screenshot. Select Free; drag the right handle by -100; read box
- Expected: Story: width/height = 0.5625 within 0.01 before and after drag. Free: ratio changed
- Command: `npx playwright test tests/e2e/crop.spec.ts -g TC-12`

### TC-13: Crop from Media panel and post editor

- Covers: AC-10, AC-1
- Precondition: Image A in library; post P1 and post P2 each have A attached as 2nd of 3 attachments
- Steps: From Media details of A click Crop, Free region, Save, screenshot. From P1 editor click Crop on A, Facebook square, Save, screenshot
- Expected: First crop: new item in library and selected. Second: P1 attachment 2 is the new item id; P2 still has A; A still in library
- Command: `npx playwright test tests/e2e/crop.spec.ts -g TC-13`

### TC-14: Animated image notice

- Covers: AC-5
- Precondition: Animated GIF in library
- Steps: Open Crop on it, screenshot
- Expected: Locator with text 'Only the first frame will be kept' visible before saving
- Command: `npx playwright test tests/e2e/crop.spec.ts -g TC-14`

### TC-15: Duplicate crop toast

- Covers: AC-7
- Precondition: Image in library, crop already saved once with Facebook square default region
- Steps: Open Crop again, Facebook square, Save, screenshot
- Expected: Toast 'Identical image already in library' visible; library item count unchanged; existing edited item selected
- Command: `npx playwright test tests/e2e/crop.spec.ts -g TC-15`
