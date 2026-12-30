# SOC-22: Phase 4: Image generation UI (editable prompt, regenerate, pick)

- Status: Done
- Depends on: [SOC-21](SOC-21.md)
- Spec: v2 (draft)

## Implementation notes

- Images stay in memory until picked. The prompt follows the style until it is edited by hand.

## Description

'Generate image' dialog, opened from the Media page and from the post editor.

Image prompt template (owned by this task): add an 'Image prompt' section to Settings > Prompts. It has built-in English and Vietnamese defaults; the default for the app language is used. The user can edit it and use 'Reset to default'. The template is stored in the settings table. Variables: {{post_text}}, {{style}}. Empty or unknown variables render as an empty string.

Prompt prefill: the default image template is always rendered. From the Media page {{post_text}} is empty. From the editor it is the text of the tab that is open (the base text, or the account override text in a 'Customize' tab). {{post_text}} is cut to 1,000 characters; when this happens, a note says 'Post text was shortened to 1,000 characters'. If no template exists (the stored value is empty), the prompt is the raw post text (also capped at 1,000). {{style}} comes from a free-text 'Style' field in the dialog (may be empty); when Style changes, the prompt is re-rendered only if the user has not yet edited the prompt by hand.

Dialog fields: Prompt (editable textarea), Style, Provider (image providers from Settings > AI > Image; the default is preselected, or the first one when there is no default), Size preset (1:1, 4:5, 16:9, 9:16, the same aspect ratios as the SOC-23 platform presets), Count (1-4, default 1). Each image adapter maps a preset to its nearest supported size. When a provider caps the number of images per request (e.g. DALL-E 3 n=1), the app sends several requests until it has the count; requests run one after another.

Generate is disabled while the prompt is empty or whitespace only. While requests run (up to 5 min each, per SOC-21), the grid shows a loading state with 'k of N done', and Generate, Regenerate and the save button are disabled, so no duplicate requests go out. Closing the dialog while requests run cancels them (abort), and any late results are ignored.

Results: generated images are written to a temp folder and shown in a grid. If every request fails, the provider's error message is shown and nothing is saved. If some fail, the successful images are shown with 'N of M failed: <message>'. The user selects one or more images and clicks 'Save selected' (Media page) or 'Attach selected' (editor). Each selected image is copied into the library as a media item with source='generated' and the exact prompt used. From the editor the items are also attached to the tab that is open: the base post, or the override for that account. Then the dialog closes. Unselected images are never added to the library. All temp files of the dialog are removed when it closes (after save, cancel or close).

Regenerate: sends a new request (or batch) with the current prompt, style, provider, size and count. The new results replace the grid. Selections not yet saved are discarded.

Disabled state: when no image provider is configured, the 'Generate image' button on the Media page and in the editor is disabled with the hint 'Set up an image provider' that links to Settings > AI > Image.

## Workflow

Async long-running requests with batching, partial failure, cancel on close, and regenerate that replaces results.

```mermaid
stateDiagram-v2
  [*] --> Editing: open dialog (prompt rendered)
  Editing --> Running: Generate (prompt not empty)
  Running --> Results: all or some succeed
  Running --> Error: all requests fail
  Running --> Closed: close dialog (abort, ignore results)
  Error --> Running: Generate again
  Results --> Running: Regenerate (grid replaced, picks discarded)
  Results --> Saved: Save/Attach selected
  Saved --> Closed
  Results --> Closed: close (nothing saved)
  Closed --> [*]: temp files removed
```

## Acceptance criteria

### AC-1

- **Given** the default English image template 'Photo for a social post about: {{post_text}}. Style: {{style}}' and the editor base text 'Iced latte promo'
- **When** 'Generate image' opens from the editor and Style is empty
- **Then** the prompt field holds exactly 'Photo for a social post about: Iced latte promo. Style: ' and the user can type into it

### AC-2

- **Given** the Media page
- **When** 'Generate image' opens
- **Then** the prompt is the template rendered with an empty {{post_text}}; unknown variables also render as an empty string

### AC-3

- **Given** post text longer than 1,000 characters
- **When** the prompt is rendered
- **Then** {{post_text}} holds only the first 1,000 characters and the note 'Post text was shortened to 1,000 characters' is shown

### AC-4

- **Given** the stored image template is empty
- **When** the dialog opens from the editor
- **Then** the prompt is the raw post text, capped at 1,000 characters

### AC-5

- **Given** Settings > Prompts > Image prompt
- **When** the user edits and saves the template, then clicks 'Reset to default'
- **Then** the edited text is used for the next dialog, and after reset the built-in default for the app language (English or Vietnamese) is restored

### AC-6

- **Given** a provider that accepts only 1 image per request and count 4
- **When** Generate runs
- **Then** 4 requests are sent one after another, each with the size the adapter mapped from the chosen preset

### AC-7

- **Given** count 4 and results shown from the editor base tab
- **When** the user selects 2 and clicks 'Attach selected'
- **Then** exactly 2 media rows are added with source='generated' and the exact prompt, the 2 unselected images are not in the library, the base post has 2 new attachments, and the dialog closes

### AC-8

- **Given** the editor with a 'Customize' tab open for account A
- **When** the user attaches 1 generated image
- **Then** it is attached to account A's override only, not to the base post

### AC-9

- **Given** the dialog opened from the Media page
- **When** the user selects 1 image and clicks 'Save selected'
- **Then** 1 media row with source='generated' is added and no post attachment is created

### AC-10

- **Given** results are shown and 1 is selected
- **When** the user edits the prompt and clicks 'Regenerate'
- **Then** a new request is sent with the edited prompt and the current provider, size and count; the grid shows only the new images; the selection is cleared and nothing is saved

### AC-11

- **Given** every request returns an error
- **When** Generate finishes
- **Then** the provider's error message text is shown and the media count is unchanged

### AC-12

- **Given** count 4 and 2 requests fail
- **When** Generate finishes
- **Then** the 2 successful images are shown with 'N of M failed: <message>' where N=2, M=4

### AC-13

- **Given** a request is running
- **When** the user looks at the dialog
- **Then** a loading state with 'k of N done' is shown and Generate, Regenerate and the save button are disabled

### AC-14

- **Given** a request is running or results are shown
- **When** the dialog is closed
- **Then** running requests are aborted, late results are ignored, no media is saved, and the dialog's temp files are deleted

### AC-15

- **Given** the prompt is empty or whitespace only
- **When** the user looks at Generate
- **Then** Generate is disabled

### AC-16

- **Given** no image provider is configured
- **When** the user looks at 'Generate image' on the Media page and in the editor
- **Then** both are disabled with the hint 'Set up an image provider' that opens Settings > AI > Image

### AC-17

- **Given** two image providers and none set as default
- **When** the dialog opens
- **Then** the first provider is preselected; when a default exists, the default is preselected

## Test cases

### TC-1: Exact render from default and edited template

- Covers: AC-1, AC-2
- Precondition: Known default template; edited template 'Ad image: {{post_text}} / {{style}} / {{unknown}}'
- Steps: Render default with post_text 'Iced latte promo' and empty style; render default with empty post_text; render edited template with style 'minimal'
- Expected: Exactly 'Photo for a social post about: Iced latte promo. Style: ', 'Photo for a social post about: . Style: ', and 'Ad image: Iced latte promo / minimal / '
- Command: `npx vitest run tests/unit/media/image-prompt.test.ts -t TC-1`

### TC-2: Post text capped at 1,000 characters

- Covers: AC-3
- Precondition: Post text of 5,000 characters
- Steps: Render prompt
- Expected: post_text part is the first 1,000 characters; result flags truncated=true
- Command: `npx vitest run tests/unit/media/image-prompt.test.ts -t TC-2`

### TC-3: No template falls back to raw text

- Covers: AC-4
- Precondition: Stored template is empty; post text 1,500 chars
- Steps: Render prompt
- Expected: Prompt equals the first 1,000 chars of the raw post text
- Command: `npx vitest run tests/unit/media/image-prompt.test.ts -t TC-3`

### TC-4: Batching when provider caps n

- Covers: AC-6
- Precondition: Mock adapter with maxPerRequest=1
- Steps: Generate count 4
- Expected: 4 sequential calls with n=1; 4 images returned
- Command: `npx vitest run tests/unit/media/image-generate-service.test.ts -t TC-4`

### TC-5: Size preset mapped to nearest supported size

- Covers: AC-6
- Precondition: Mock adapter supporting 1024x1024, 1024x1792, 1792x1024
- Steps: Map presets 1:1, 4:5, 16:9, 9:16
- Expected: 1024x1024, 1024x1024... nearest by ratio: 1:1->1024x1024, 4:5->1024x1024, 16:9->1792x1024, 9:16->1024x1792
- Command: `npx vitest run tests/unit/media/image-generate-service.test.ts -t TC-5`

### TC-6: Partial failure result

- Covers: AC-12
- Precondition: Mock: 2 of 4 calls fail with 'rate limited'
- Steps: Generate count 4
- Expected: Result has 2 images, failed=2, total=4, message 'rate limited'
- Command: `npx vitest run tests/unit/media/image-generate-service.test.ts -t TC-6`

### TC-7: Cancel aborts and cleans temp

- Covers: AC-14
- Precondition: Mock slow adapter; temp folder
- Steps: Start generate, cancel the session
- Expected: Abort signal fired; late result ignored; temp folder of the session is empty; media table unchanged
- Command: `npx vitest run tests/unit/media/image-generate-service.test.ts -t TC-7`

### TC-8: Only selected images are saved

- Covers: AC-7, AC-14
- Precondition: Session with 4 temp images
- Steps: Save 2 selected, close session
- Expected: 2 media rows with source='generated' and prompt; other 2 not in library; temp files removed
- Command: `npx vitest run tests/unit/media/image-generate-service.test.ts -t TC-8`

### TC-9: Editor prefill and edit prompt

- Covers: AC-1
- Precondition: Mock image provider; editor with base text 'Iced latte promo'
- Steps: Open 'Generate image', read prompt, type ' extra', screenshot
- Expected: Prompt equals the rendered default, then ends with ' extra'
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-9`

### TC-10: Generate 4, attach 2 from editor

- Covers: AC-7, AC-13
- Precondition: Mock provider with delay; editor base tab
- Steps: Count 4, Generate, check loading state and disabled buttons, wait, select 2, 'Attach selected', screenshot
- Expected: Loading 'k of 4 done' shown with buttons disabled; DB has exactly 2 new media rows with source='generated' and exact prompt, 2 new post_media rows for the base post, unselected not saved
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-10`

### TC-11: Save from Media page without attaching

- Covers: AC-9, AC-2
- Precondition: Mock provider
- Steps: Open from Media page, check prompt, Generate count 1, select, 'Save selected', screenshot
- Expected: Prompt has empty post_text; 1 new media row source='generated'; no new post_media rows
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-11`

### TC-12: Regenerate replaces grid

- Covers: AC-10
- Precondition: Mock returns different image IDs per request; results shown, 1 selected
- Steps: Edit prompt, change size to 9:16, Regenerate, screenshot
- Expected: Mock got the edited prompt, size and count; grid shows only new image IDs; no selection; media count unchanged
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-12`

### TC-13: All requests fail

- Covers: AC-11
- Precondition: Mock returns 500 with message 'Quota exceeded'
- Steps: Generate, screenshot
- Expected: 'Quota exceeded' is shown; media count unchanged
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-13`

### TC-14: Partial failure in UI

- Covers: AC-12
- Precondition: Mock with n cap 1; 2 of 4 calls fail 'rate limited'
- Steps: Count 4, Generate, screenshot
- Expected: 2 images shown and '2 of 4 failed: rate limited'
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-14`

### TC-15: Close while running

- Covers: AC-14
- Precondition: Mock with 5 s delay
- Steps: Generate, close dialog, wait 6 s, screenshot
- Expected: No media saved; dialog temp folder deleted
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-15`

### TC-16: Disabled without provider

- Covers: AC-16
- Precondition: No image provider
- Steps: Open Media page, screenshot; open editor, screenshot; click hint
- Expected: Both buttons disabled with hint; link opens Settings > AI > Image
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-16`

### TC-17: Provider preselection and empty prompt

- Covers: AC-17, AC-15
- Precondition: Two providers, no default
- Steps: Open dialog, check provider; clear prompt; set default, reopen, screenshot
- Expected: First provider preselected; Generate disabled with empty prompt; default preselected after set
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-17`

### TC-18: Attach to account override tab

- Covers: AC-8
- Precondition: Editor with 'Customize' tab for account A open
- Steps: Generate, select 1, 'Attach selected', screenshot
- Expected: Prompt uses account A's text; image attached to A's override only, base post attachments unchanged
- Command: `npx playwright test tests/e2e/image-generate.spec.ts -g TC-18`

### TC-19: Edit and reset image template

- Covers: AC-5
- Precondition: App language English, then Vietnamese
- Steps: Edit Image prompt in Settings > Prompts, save, open dialog; click 'Reset to default'; switch language to Vietnamese, reset, screenshot
- Expected: Dialog uses edited text; after reset English default restored; in Vietnamese reset restores Vietnamese default
- Command: `npx playwright test tests/e2e/image-prompt-settings.spec.ts -g TC-19`
