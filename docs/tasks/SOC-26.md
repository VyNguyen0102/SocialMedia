# SOC-26: Phase 5: Video generation UI with editable prompt and progress

- Status: Done
- Depends on: [SOC-24](SOC-24.md), [SOC-25](SOC-25.md)
- Spec: v1 (draft)

## Implementation notes

- A video for a post needs a saved post. Jobs have their own page, `/jobs`.

## Description

'Generate video' dialog from Media and the post editor: prompt prefilled from the default video prompt template (Settings > Prompts, editable), provider, aspect ratio (16:9, 9:16, 1:1), duration (from provider options). Start creates a job and closes the dialog; a Jobs panel (badge in the sidebar) lists jobs with progress bars and Cancel. A desktop notification fires on success or failure. When started from the editor, the finished video is attached to the post.

## Acceptance criteria

### AC-1

- **Given** the default video template and post text
- **When** the dialog opens
- **Then** the prompt is prefilled and editable; aspect and duration options match the chosen provider

### AC-2

- **Given** a started job
- **When** the user navigates to other pages
- **Then** the Jobs panel shows the job with a progress bar and the sidebar badge shows the running count

### AC-3

- **Given** a job started from the editor
- **When** it succeeds
- **Then** a notification appears and the video is attached to that post with its platform check result

### AC-4

- **Given** a job fails
- **When** the failure is recorded
- **Then** a notification and the error text are shown in the Jobs panel

## Test cases

### TC-1: Dialog prefilled

- Covers: AC-1
- Precondition: Mock Veo provider
- Steps: Open dialog from editor, screenshot
- Expected: Prompt and options shown
- Command: `npx playwright test tests/e2e/video-generate.spec.ts -g TC-1`

### TC-2: Progress in Jobs panel

- Covers: AC-2
- Precondition: Mock provider progressing
- Steps: Start job, go to Calendar, open Jobs panel, screenshot
- Expected: Progress bar and badge
- Command: `npx playwright test tests/e2e/video-generate.spec.ts -g TC-2`

### TC-3: Attach on success

- Covers: AC-3
- Precondition: Mock succeeds quickly
- Steps: Start from editor, wait, screenshot editor
- Expected: Video attached with check result
- Command: `npx playwright test tests/e2e/video-generate.spec.ts -g TC-3`

### TC-4: Failure shown

- Covers: AC-4
- Precondition: Mock fails
- Steps: Start job, screenshot Jobs panel
- Expected: Error text shown
- Command: `npx playwright test tests/e2e/video-generate.spec.ts -g TC-4`
