# SOC-25: Phase 5: Video generation providers and long-running job engine

- Status: Done
- Depends on: [SOC-13](SOC-13.md), [SOC-16](SOC-16.md)
- Spec: v2 (draft)

## Implementation notes

- Veo was replaced by Gemini Omni, which can be cancelled. fal.ai is tested through its queue status. Extra error `interrupted` for jobs that the app lost.
- No video was made with a real key.

## Description

Video adapters: Google Veo (Gemini API long-running operation), Replicate and fal.ai queue. No separate Runway, Kling or Luma adapters. Settings > AI > Video shows a help text: "Kling, Luma and Runway models are available through Replicate or fal.ai." Settings > AI > Video has a provider list, a default provider selector and a Test connection button.

Adapter interface: testConnection(), submit(prompt, params) -> external_id, poll(external_id) -> { state: queued|running|succeeded|failed, progress: 0-100 | null, queuePosition?: number, resultUrl?: string, error?: string }, cancel?(external_id), download(resultUrl) -> file.
Progress per adapter:
- Veo: always progress null (the operation only reports done true/false).
- fal.ai: IN_QUEUE -> running, progress null, queuePosition set. IN_PROGRESS -> running, progress null. COMPLETED -> succeeded.
- Replicate: progress = the last "NN%" found in the prediction logs, otherwise null.
progress null means indeterminate. The renderer shows an indeterminate bar. No time-based estimates.

Test connection never starts a billable generation. It uses one cheap authenticated call with a 30 s timeout:
- Veo: Gemini GET models/{model}.
- Replicate: GET /v1/account.
- fal.ai: authenticated GET to the fal Platform API models endpoint for the configured model id.
Results: "Connected", "Invalid API key" (HTTP 401/403), "Model not found" (HTTP 404), "Timed out after 30 s".

Jobs table: id, provider_id, prompt, params (JSON), status queued|running|succeeded|failed|cancelled, progress (0-100 or NULL), queue_position, external_id, result_url, error, error_code (submit_failed|provider_error|timeout|provider_missing|download_failed), warning, media_id, created_at, started_at (set at successful submission), finished_at, updated_at.

Job runner:
- Ticks every 10 s.
- Runs at most 3 jobs at once, counted globally across all providers. Queued jobs start FIFO.
- The 30 min timeout counts from started_at, so time spent queued does not count.
- At startup the runner resumes every running job with its stored external_id and never submits it again. It polls each resumed job once before it applies the timeout.
- On timeout it calls the provider cancel API when supported, then sets status failed.
- Cancel sets status cancelled, stops polling, and calls the provider cancel API when supported (Replicate, fal.ai). Veo has no cancel. Cancel is final: a later succeeded poll result is ignored and the result is never downloaded. If cancel is not supported or the cancel call fails, the job gets the warning "The provider may still charge for this job." and the error is logged.
- Submission failure (invalid key, quota, bad params): queued -> failed with error_code submit_failed and the provider message. The slot is freed.
- If the provider was deleted or its API key is missing while a job is queued or running, the job fails with error_code provider_missing and the message "Video provider not configured".
- On success the video is downloaded into the media library through the SOC-24 import pipeline. Veo file URIs are fetched with the x-goog-api-key header. The pipeline runs ffprobe metadata (duration, width, height, codec, file size) and creates a poster frame. The media item gets source=generated, prompt, provider_id and job_id, and the job's media_id is set. No per-platform checks run here. Those stay in the post editor.
- If the download fails: status failed, error_code download_failed, external_id and result_url kept. "Retry download" (jobs:retryDownload) polls the provider again for a fresh result URL, downloads it and never resubmits. If the provider no longer returns a result, the job stays failed with "Result expired at provider".

IPC: jobs:list, jobs:get, jobs:create, jobs:cancel, jobs:retryDownload. Main -> renderer event jobs:updated carries the full job row and fires on every change to status, progress, queue_position, warning or media_id.

## Workflow

Long-running async jobs with several states, external providers, timeout, cancel, resume after restart and download retry.

```mermaid
stateDiagram-v2
  [*] --> queued
  queued --> running: slot free (max 3 global), submit ok, started_at set
  queued --> failed: submit error or provider missing
  queued --> cancelled: user cancels
  running --> running: poll every 10s, update progress / queue position
  running --> running: app restart, poll once with external_id before timeout check
  running --> succeeded: done, video downloaded, ffprobe + poster, media_id set
  running --> failed: provider error, provider missing, or 30 min since started_at (cancel API called if supported)
  running --> failed: download failed (external_id and result_url kept)
  running --> cancelled: user cancels (cancel API if supported, else warning)
  failed --> succeeded: Retry download (download_failed only, no resubmit)
  succeeded --> [*]
  cancelled --> [*]
```

## Acceptance criteria

### AC-1

- **Given** Settings > AI > Video
- **When** the user opens the add provider form
- **Then** exactly the types Google Veo, Replicate and fal.ai are offered, a default provider selector and a Test connection button are visible, and the help text 'Kling, Luma and Runway models are available through Replicate or fal.ai.' is shown

### AC-2

- **Given** a configured video provider
- **When** the user clicks Test connection
- **Then** exactly one non-generating request is made (Veo GET models/{model}, Replicate GET /v1/account, fal.ai Platform API models call) and the result is 'Connected', 'Invalid API key' on 401/403, 'Model not found' on 404, or 'Timed out after 30 s' when no response arrives in 30 s

### AC-3

- **Given** a submitted job on a provider that reports progress
- **When** the provider reports 40%
- **Then** within one poll the job row has status running and progress 40, and a jobs:updated event with that row is sent to the renderer

### AC-4

- **Given** a job on a provider that reports no percentage (Veo, or fal.ai IN_QUEUE with position 3)
- **When** a poll runs
- **Then** the job has status running and progress NULL, for fal.ai queue_position is 3, and jobs:updated is sent

### AC-5

- **Given** a job running at app quit
- **When** the app restarts
- **Then** polling resumes with the stored external_id and no new submission is made

### AC-6

- **Given** a job whose started_at is more than 30 min ago when the app restarts
- **When** the first poll after restart returns succeeded
- **Then** the video is downloaded and the job becomes succeeded, not failed; if that first poll returns running instead, the job becomes failed with 'Timed out after 30 min'

### AC-7

- **Given** a job that waited 20 min in the queue and then started
- **When** 30 min have passed since started_at
- **Then** it is not failed before that point; at the first poll at or after 30 min the provider cancel API is called when supported and the status becomes failed with error_code timeout and error 'Timed out after 30 min'

### AC-8

- **Given** a running job on Replicate or fal.ai
- **When** the user cancels
- **Then** the provider cancel endpoint is called once, the status becomes cancelled, polling stops and warning is empty

### AC-9

- **Given** a running job on Veo (no cancel API)
- **When** the user cancels
- **Then** no cancel request is sent, the status becomes cancelled, polling stops, the result is never downloaded, and warning is 'The provider may still charge for this job.'

### AC-10

- **Given** a running job
- **When** the provider cancel call fails, or a poll in flight returns succeeded after the user cancelled
- **Then** the status stays cancelled, no download request is made, no media item is created, and for a failed cancel call the warning 'The provider may still charge for this job.' is set and the error is logged

### AC-11

- **Given** a queued job
- **When** submission fails (HTTP 401, 429 or 400)
- **Then** the status becomes failed with error_code submit_failed, the provider error message is stored, external_id stays NULL, and the next queued job can take the slot

### AC-12

- **Given** a queued or running job
- **When** its provider is deleted or its API key is removed
- **Then** at the next tick the job becomes failed with error_code provider_missing and error 'Video provider not configured', and no provider request is made

### AC-13

- **Given** a job succeeds
- **When** the result URL is available
- **Then** the video is downloaded into the library (Veo with the x-goog-api-key header), a media item with source=generated, the prompt, provider_id and job_id is created with ffprobe metadata (duration, width, height, codec, size) and a poster frame, the job's media_id is set, and no per-platform checks run

### AC-14

- **Given** a job whose provider reports succeeded
- **When** the result download fails
- **Then** the status becomes failed with error_code download_failed, external_id and result_url are kept; jobs:retryDownload polls the provider for a fresh URL and downloads without resubmitting, and if the provider returns no result the error becomes 'Result expired at provider'

### AC-15

- **Given** 4 jobs queued across 2 providers
- **When** the runner ticks
- **Then** at most 3 are running at any time (global limit); when one running job finishes or is cancelled, the 4th job is submitted on the next tick

## Test cases

### TC-1: Video provider settings form

- Covers: AC-1
- Precondition: App launched with an empty database
- Steps: Open Settings > AI > Video, open the add provider form, read the type options, check the default selector, the Test connection button and the help text, save a screenshot
- Expected: Types are exactly Google Veo, Replicate, fal.ai; default selector and Test connection button are visible; Kling/Luma/Runway help text is shown; screenshot saved
- Command: `npx playwright test tests/e2e/video-settings.spec.ts -g TC-1`

### TC-2: Test connection success uses no generation call

- Covers: AC-2
- Precondition: HTTP mock for Veo, Replicate and fal.ai that returns 200 on the cheap endpoints and records all requests
- Steps: Call testConnection on each adapter
- Expected: Each returns 'Connected'; each sends exactly one request to its cheap endpoint; no submit or generation endpoint is hit
- Command: `npx vitest run tests/unit/ai/video-test-connection.test.ts -t TC-2`

### TC-3: Test connection invalid key, missing model and timeout

- Covers: AC-2
- Precondition: HTTP mock returns 401, then 404, then never responds; fake timers
- Steps: Call testConnection three times and advance 30 s for the last one
- Expected: 'Invalid API key', 'Model not found', 'Timed out after 30 s'
- Command: `npx vitest run tests/unit/ai/video-test-connection.test.ts -t TC-3`

### TC-4: Progress update and jobs:updated event

- Covers: AC-3
- Precondition: Mock provider reports running at 40%, fake timers, spy on the jobs:updated emitter
- Steps: Create a job, advance 10 s
- Expected: Job row has status running and progress 40; jobs:updated was emitted with that row
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-4`

### TC-5: Providers without percentage progress

- Covers: AC-4
- Precondition: Veo mock operation with done=false; fal.ai mock returns IN_QUEUE position 3, then IN_PROGRESS; Replicate mock with logs that have no percentage
- Steps: Call poll on each adapter
- Expected: Veo: running, progress null. fal.ai: running, progress null, queuePosition 3, then running, progress null. Replicate: progress null
- Command: `npx vitest run tests/unit/ai/video-adapters.test.ts -t TC-5`

### TC-6: Resume after restart

- Covers: AC-5
- Precondition: DB with a running job with external_id 'ext-1' and started_at 5 min ago
- Steps: Start a new runner instance, advance one tick
- Expected: poll called with 'ext-1'; submit never called
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-6`

### TC-7: Restart after more than 30 min

- Covers: AC-6
- Precondition: DB with two running jobs with started_at 2 h ago; the mock returns succeeded with a fixture URL for job A and running for job B
- Steps: Start a new runner instance, advance one tick
- Expected: Job A: succeeded, media_id set. Job B: failed with 'Timed out after 30 min'. Poll ran once for each job before the timeout check
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-7`

### TC-8: Timeout counts from started_at and cancels at provider

- Covers: AC-7
- Precondition: Replicate mock stays running, 3 other jobs fill the slots for 20 min, fake timers
- Steps: Free a slot after 20 min, advance 29 min 50 s, check, then advance 20 s more
- Expected: Still running at 29 min 50 s after started_at; then failed with error_code timeout and 'Timed out after 30 min'; the Replicate cancel endpoint was called once
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-8`

### TC-9: Cancel with provider support

- Covers: AC-8
- Precondition: Running jobs on mock Replicate and mock fal.ai
- Steps: Call jobs:cancel for each, advance 30 s
- Expected: Each cancel endpoint hit once; status cancelled; no further poll requests; warning empty
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-9`

### TC-10: Cancel without provider support (Veo)

- Covers: AC-9
- Precondition: Running job on mock Veo
- Steps: Call jobs:cancel, then let the mock operation report done with a result, advance 30 s
- Expected: No cancel request sent; status cancelled; no poll or download request after cancel; warning 'The provider may still charge for this job.'
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-10`

### TC-11: Cancel call fails

- Covers: AC-10
- Precondition: Running job on mock Replicate whose cancel endpoint returns 500
- Steps: Call jobs:cancel
- Expected: Status cancelled; warning 'The provider may still charge for this job.'; an error log entry exists
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-11`

### TC-12: Cancel races with success

- Covers: AC-10
- Precondition: Running job; the mock poll response is delayed and then returns succeeded with a URL
- Steps: Start a poll, call jobs:cancel before the poll resolves, resolve the poll
- Expected: Status cancelled; no download request; no media item created; media_id NULL
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-12`

### TC-13: Submission failure

- Covers: AC-11
- Precondition: Mock submit returns 401, 429 and 400 for three queued jobs; a fourth job is queued
- Steps: Advance ticks
- Expected: The three jobs are failed with error_code submit_failed and the provider message; external_id NULL; the fourth job is running
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-13`

### TC-14: Provider deleted or key removed

- Covers: AC-12
- Precondition: One queued job on provider P1 and one running job on provider P2
- Steps: Delete P1, remove the API key of P2 from the secret store, advance one tick
- Expected: Both jobs failed with error_code provider_missing and 'Video provider not configured'; no HTTP request was made to P1 or P2
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-14`

### TC-15: Success downloads video into library

- Covers: AC-13
- Precondition: Mock Veo returns a fixture mp4 URI; the mock checks for the x-goog-api-key header; ffprobe available
- Steps: Complete the job
- Expected: Download request carried x-goog-api-key; media item has source=generated, prompt, provider_id, job_id, duration, width, height, codec, size and a poster frame; job status succeeded with media_id set; checkVideo not called
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-15`

### TC-16: Download failure and Retry download

- Covers: AC-14
- Precondition: Mock Replicate returns succeeded with URL u1, and the download of u1 returns 403 (expired)
- Steps: Complete the job; set the mock to return a fresh URL u2 and call jobs:retryDownload; for a second job let the provider return no output and call jobs:retryDownload
- Expected: First job: failed with download_failed, external_id and result_url kept, then succeeded with media_id after the retry, and submit was called only once. Second job: failed with 'Result expired at provider'
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-16`

### TC-17: Global concurrency limit and queue drain

- Covers: AC-15
- Precondition: 4 queued jobs: 2 on Replicate, 2 on fal.ai; fake timers; the running count is tracked on every change
- Steps: Start the runner, check, complete one running job, advance one tick, then cancel another and advance one tick
- Expected: 3 running and 1 queued after start; the 4th job is submitted on the tick after the first completion; running never exceeds 3
- Command: `npx vitest run tests/unit/jobs/video-jobs.test.ts -t TC-17`
