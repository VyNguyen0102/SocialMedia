# SOC-21: Phase 4: Image generation providers

- Status: Done
- Depends on: [SOC-13](SOC-13.md), [SOC-16](SOC-16.md)
- Spec: v2 (draft)

## Implementation notes

- DALL-E was dropped. Sizes follow the four supported ratios.

## Description

Image adapters on the SOC-16 provider framework: OpenAI Images, Stability AI, Replicate, fal.ai, ComfyUI. Settings > AI > Image: add/edit/delete, default provider, Test connection. API keys go to the secret store (SOC-3). The base URL can be edited for every type, so tests point adapters at a local mock server.

Interface (main process):
generate({ prompt, sizePreset, count }, { signal }) -> Promise<Array<{ bytes: Buffer, mime: string }>>
testConnection() -> Promise<{ ok: true } | { ok: false, status?: number, message: string }>

Count: an integer from 1 to 4 (same cap as SOC-22). Anything else is rejected before a request with 'Count must be 1 to 4'. The adapter first asks for `count` images using the provider's native batch field. If a call returns fewer, it makes more calls, one at a time, until it has `count`. It makes at most `count` calls and drops extra images. A call that returns 0 images fails with 'Provider returned no images'.
- OpenAI gpt-image-1 and dall-e-2: n=count. dall-e-3: n=1, repeated.
- Stability: always one image per request, repeated.
- Replicate: num_outputs=count. fal.ai: num_images=count. The 'extra input JSON' can override both.
- ComfyUI: the batch size lives in the workflow. Each queued prompt adds every image from its output nodes.

Size presets: shared list in src/shared/image-sizes.ts. SOC-22's 'size preset' uses the same list. Mapping:
- square: OpenAI gpt-image-1/dall-e-2 1024x1024, dall-e-3 1024x1024; Stability aspect_ratio 1:1; Replicate aspect_ratio "1:1"; fal.ai image_size "square_hd"; ComfyUI 1024x1024
- portrait: gpt-image-1 1024x1536, dall-e-3 1024x1792, dall-e-2 1024x1024; Stability 2:3; Replicate "2:3"; fal.ai "portrait_4_3"; ComfyUI 832x1216
- landscape: gpt-image-1 1536x1024, dall-e-3 1792x1024, dall-e-2 1024x1024; Stability 3:2; Replicate "3:2"; fal.ai "landscape_4_3"; ComfyUI 1216x832
ComfyUI uses optional {{width}}/{{height}} placeholders. Without them, the size set in the workflow is used.

Requests per adapter:
- OpenAI: POST {base}/v1/images/generations, 'Authorization: Bearer <key>', JSON { model, prompt, n, size }. dall-e models also get response_format "b64_json". Output: data[].b64_json is decoded.
- Stability: POST {base}/v2beta/stable-image/generate/{core|ultra|sd3}, chosen by the model field. 'Authorization: Bearer <key>', 'Accept: image/*', multipart fields prompt, aspect_ratio, output_format=png. sd3 also sends model (e.g. sd3.5-large). Output: the response body is the image.
- Replicate: the model field is 'owner/name' -> POST {base}/v1/models/{owner}/{name}/predictions, or a 64-hex version id -> POST {base}/v1/predictions with { version }. 'Authorization: Bearer <token>'. Body { input }. input = { prompt, aspect_ratio, num_outputs } merged with the optional 'extra input JSON'; extra keys win. Poll GET {base}/v1/predictions/{id}. Output: a URL string or an array of URL strings, each downloaded.
- fal.ai: the model field is the endpoint id (e.g. fal-ai/flux/dev). POST {queue}/{endpoint} with 'Authorization: Key <key>'. Body = { prompt, image_size, num_images } merged with the extra input JSON; extra keys win. Poll GET {queue}/{endpoint}/requests/{id}/status, then GET {queue}/{endpoint}/requests/{id}. Output: images[].url, each downloaded.
- ComfyUI: URL (default http://127.0.0.1:8188) and workflow JSON in API format. POST {url}/prompt { prompt: workflow, client_id }, then poll GET {url}/history/{prompt_id}. Every images[] entry in outputs is fetched with GET {url}/view?filename&subfolder&type.

Async providers (Replicate, fal.ai, ComfyUI) are polled every 2 s. The limit is 5 min from submit. On timeout, or when the signal aborts, the remote job is canceled before the error is raised. Replicate: POST /v1/predictions/{id}/cancel. fal.ai: PUT {queue}/{endpoint}/requests/{id}/cancel. ComfyUI: POST /queue { delete: [prompt_id] } and POST /interrupt.

Timeouts: OpenAI and Stability generation requests and every output download: 180 s each. Each poll request: 30 s. Test connection: 30 s.

MIME: detected from the magic bytes (PNG, JPEG, WebP, GIF). The Content-Type header is not trusted. Bytes that are not one of these image types fail with 'Provider returned non-image data'.

ComfyUI workflow: on save it must parse as JSON ('Workflow is not valid JSON'). It must be API format: an object whose values all have class_type and inputs. UI format (top-level nodes/links arrays) is rejected with 'Use "Export (API)" format from ComfyUI'. It must contain {{prompt}} ('Workflow must contain {{prompt}}'). Substitution walks the parsed object, never the raw text. {{prompt}} inside string values is replaced with the raw prompt, and JSON.stringify escapes it. A string value that is exactly "{{width}}", "{{height}}" or "{{seed}}" becomes a number. {{seed}} is a new random integer per queued prompt.

Test connection uses no-cost calls only and never generates an image:
- OpenAI: GET /v1/models
- Stability: GET /v1/user/account
- Replicate: GET /v1/account
- ComfyUI: GET /system_stats
- fal.ai: GET {queue}/{endpoint}/requests/00000000-0000-0000-0000-000000000000/status. 401/403 means the key is invalid. 404 or 200 means the key was accepted, shown as 'Key accepted'. The Settings help text says this does not prove the model will run.

Errors: no automatic retry inside adapters. Each failure carries the provider's own message.

## Workflow

Async jobs with polling, a timeout, user abort, remote cancel and several failure branches.

```mermaid
flowchart TD
  A[generate called] --> V{count 1..4?}
  V -- no --> E0[Error: Count must be 1 to 4]
  V -- yes --> T{Provider type}
  T -- OpenAI / Stability --> S[Sync request, 180 s timeout]
  S -- ok --> D[Decode or download images]
  S -- HTTP error / timeout --> E1[Error with status and provider message]
  T -- Replicate / fal.ai / ComfyUI --> Q[Submit job]
  Q -- HTTP error / refused --> E1
  Q -- ok --> P[Poll every 2 s]
  P -- still running, < 5 min --> P
  P -- succeeded --> D
  P -- failed / canceled / execution error --> E2[Error with provider message]
  P -- 5 min reached --> C1[Cancel remote job] --> E3[Error: Timed out after 5 min]
  P -- signal aborted --> C2[Cancel remote job] --> E4[Error: Canceled]
  D --> M{Magic bytes are an image?}
  M -- no --> E5[Error: Provider returned non-image data]
  M -- yes --> N{Have count images?}
  N -- no, calls < count --> T
  N -- yes --> R[Return count images: bytes + mime]
```

## Acceptance criteria

### AC-1

- **Given** Settings > AI > Image
- **When** the user opens the add provider form
- **Then** the types OpenAI Images, Stability AI, Replicate, fal.ai and ComfyUI are offered. OpenAI/Stability show API key, base URL and model. Replicate/fal.ai show API key, base URL, model and an optional 'Extra input JSON'. ComfyUI shows URL and workflow JSON. Saving extra input that is not a JSON object is blocked with 'Extra input must be a JSON object'.

### AC-2

- **Given** each adapter pointed at a mock server
- **When** generate({ prompt, sizePreset: 'square', count: 1 }) is called
- **Then** the mock records the method, URL path, auth header and body fields listed in the description for that adapter: OpenAI 'Bearer', Stability 'Bearer' + multipart, Replicate 'Bearer' + input merged with extra JSON, fal.ai 'Key', ComfyUI /prompt with the substituted workflow. One image is returned.

### AC-3

- **Given** a provider or model that returns fewer images per call than requested (Stability, dall-e-3, ComfyUI with batch 1, or a Replicate model that ignores num_outputs)
- **When** generate is called with count 3
- **Then** the adapter makes exactly 3 calls and returns 3 images. With count 0 or 5 no request is made and the error is 'Count must be 1 to 4'. If more images come back than requested, only count are returned.

### AC-4

- **Given** the size presets square, portrait and landscape
- **When** each adapter builds its request
- **Then** the size value sent matches the mapping table in the description exactly (e.g. gpt-image-1 portrait -> size '1024x1536', Stability landscape -> aspect_ratio '3:2', fal.ai square -> image_size 'square_hd', ComfyUI portrait -> width 832 and height 1216 as numbers).

### AC-5

- **Given** a provider returns PNG, JPEG or WebP data (base64, a body or URLs to download)
- **When** generate finishes
- **Then** each result has the raw bytes and a mime detected from the magic bytes (image/png, image/jpeg, image/webp), even if the Content-Type header is wrong. Non-image bytes fail with 'Provider returned non-image data'.

### AC-6

- **Given** a Replicate, fal.ai or ComfyUI job that never finishes
- **When** generate is running
- **Then** status is polled every 2 s. At 4 min 58 s there is no error yet. At 5 min the remote job is canceled (Replicate POST /cancel, fal.ai PUT /cancel, ComfyUI POST /queue delete + /interrupt) and generation fails with 'Timed out after 5 min'.

### AC-7

- **Given** an async generation in progress
- **When** the AbortSignal passed to generate is aborted
- **Then** polling stops, the remote cancel call is made once, and generate rejects with 'Canceled' within 1 s.

### AC-8

- **Given** a provider failure
- **When** generate is called
- **Then** it rejects with the provider's message: HTTP 401/429/5xx -> 'HTTP <status>: <provider message>'; OpenAI 400 with code content_policy_violation or moderation_blocked, or a Stability 403 moderation response -> 'Rejected by content policy: <message>'; Replicate status failed -> 'Replicate prediction failed: <error>'; Replicate status canceled -> 'Replicate prediction was canceled'; fal.ai error -> 'fal.ai request failed: <detail>'; ComfyUI node_errors -> 'ComfyUI rejected workflow: <node>: <message>'; ComfyUI execution_error -> 'ComfyUI execution error: <exception_message>'; ComfyUI no images in outputs -> 'ComfyUI workflow produced no images (add a SaveImage node)'; ComfyUI connection refused -> 'Cannot reach ComfyUI at <url>. Is it running?'; failed output download -> 'Could not download image: HTTP <status>'.

### AC-9

- **Given** an OpenAI or Stability request or an output download with no response
- **When** 180 s pass
- **Then** the request is aborted and generate rejects with 'Request timed out after 180 s'. A response at 179 s still succeeds.

### AC-10

- **Given** a configured provider
- **When** 'Test connection' is clicked
- **Then** only the no-cost endpoint for that type is called (OpenAI GET /v1/models, Stability GET /v1/user/account, Replicate GET /v1/account, ComfyUI GET /system_stats, fal.ai status probe) and no generation endpoint is hit. 200 shows success (fal.ai 404 shows 'Key accepted'), and other statuses show 'HTTP <status>: <message>'. With no response, 'Timed out after 30 s' is shown at 30 s.

### AC-11

- **Given** a ComfyUI workflow being saved
- **When** it is not valid JSON, is UI format, or has no {{prompt}}
- **Then** save is blocked with 'Workflow is not valid JSON', 'Use "Export (API)" format from ComfyUI' or 'Workflow must contain {{prompt}}', checked in that order.

### AC-12

- **Given** a valid API-format workflow with "text": "{{prompt}}" and optional "{{width}}", "{{height}}", "{{seed}}"
- **When** the prompt is 'Say "hi"\nCà phê sữa đá' and sizePreset is landscape
- **Then** the body sent to /prompt is valid JSON. The text input equals the prompt exactly, including quotes, newline and Vietnamese letters. No other keys are added or changed. width=1216 and height=832 are numbers, and seed is an integer that is different for each queued prompt.

## Test cases

### TC-1: Image provider form and field validation

- Covers: AC-1, AC-11
- Precondition: App launched with an empty database
- Steps: Open Settings > AI > Image > Add. Read the type list and take a screenshot. Pick each type and check its fields; screenshot ComfyUI. Pick Replicate, enter '[1]' as extra input and save. Pick ComfyUI, paste a UI-format workflow and save. Screenshot each error.
- Expected: 5 types listed. Fields per type as in AC-1. 'Extra input must be a JSON object' and 'Use "Export (API)" format from ComfyUI' are shown and nothing is saved. Screenshots are saved to CTT_EVIDENCE_DIR (or a temp folder).
- Command: `npx playwright test tests/e2e/image-settings.spec.ts -g TC-1`

### TC-2: Request shape, size mapping and mime per adapter

- Covers: AC-2, AC-4, AC-5
- Precondition: Local mock HTTP server records requests and serves fixture PNG/JPEG/WebP bytes. Each adapter's base URL points at it.
- Steps: For each adapter, call generate with count 1 for each of square, portrait and landscape. OpenAI runs with gpt-image-1, dall-e-3 and dall-e-2. Replicate runs with 'owner/name' and with a 64-hex version id and extra input {"guidance":3,"num_outputs":2}. The mock returns JPEG bytes with 'Content-Type: image/png' for one call, and plain text for another.
- Expected: Per adapter: method, path, auth scheme (Bearer/Bearer/Bearer/Key/none), required body fields and the size value match the description table. Replicate input contains guidance=3 and num_outputs=2 (extra wins). Results contain bytes equal to the fixture and mime from magic bytes (JPEG reported as image/jpeg despite the header). Plain text fails with 'Provider returned non-image data'.
- Command: `npx vitest run tests/unit/ai/image-adapters.test.ts -t TC-2`

### TC-3: Polling cadence, 5 min timeout and remote cancel

- Covers: AC-6
- Precondition: Vitest fake timers. Mock Replicate prediction stays 'processing', fal.ai status stays IN_PROGRESS, and ComfyUI history stays empty.
- Steps: For each of Replicate, fal.ai and ComfyUI: start generate, advance time in 2 s steps to 4:58, then to 5:00.
- Expected: Poll requests happen at 2 s intervals (150 polls by 5:00, none closer than 2 s). No rejection at 4:58. At 5:00 the cancel call is made once (Replicate POST /v1/predictions/{id}/cancel, fal.ai PUT .../cancel, ComfyUI POST /queue with delete and POST /interrupt) and the error is 'Timed out after 5 min'.
- Command: `npx vitest run tests/unit/ai/image-adapters.test.ts -t TC-3`

### TC-4: Test connection: no-cost endpoints, errors and 30 s timeout

- Covers: AC-10
- Precondition: Mock server with per-route responses 200, 403 and a route that never responds. Fake timers for the hang case.
- Steps: Run testConnection for every type against 200, then 403 with a JSON error message. Then run fal.ai against 404, then each type against the hanging route and advance 29 s and then 30 s.
- Expected: Only the listed no-cost path is requested; generation paths have 0 hits. 200 -> ok. 403 -> 'HTTP 403: <message>'. fal.ai 404 -> 'Key accepted'. Hang: still pending at 29 s, 'Timed out after 30 s' at 30 s.
- Command: `npx vitest run tests/unit/ai/image-adapters.test.ts -t TC-4`

### TC-5: ComfyUI workflow validation and safe substitution

- Covers: AC-11, AC-12
- Precondition: Workflow validator and substitution function; fixture API-format workflow with "text": "{{prompt}}", "width": "{{width}}", "height": "{{height}}", "seed": "{{seed}}"; fixture UI-format workflow
- Steps: Validate: '{bad json', the UI-format fixture, an API workflow without {{prompt}}, and the valid fixture. Substitute the prompt 'Say "hi"\nCà phê sữa đá' with landscape twice.
- Expected: Errors in order: 'Workflow is not valid JSON', 'Use "Export (API)" format from ComfyUI', 'Workflow must contain {{prompt}}'; the valid one passes. The substituted output passes JSON.parse. text equals the prompt exactly, width 1216 and height 832 are numbers, the seeds are integers that differ, and all other nodes deep-equal the fixture.
- Command: `npx vitest run tests/unit/ai/image-adapters.test.ts -t TC-5`

### TC-6: Count handling with repeated calls

- Covers: AC-3
- Precondition: Mock server; Stability returns 1 image per call; OpenAI dall-e-3 returns 1; ComfyUI outputs 1 image per prompt; Replicate model returns 1 URL despite num_outputs=3; fal.ai returns 5 images for num_images=4
- Steps: Call generate with count 3 for Stability, dall-e-3, ComfyUI and Replicate; count 4 for fal.ai; count 0 and 5 for any adapter.
- Expected: Stability: exactly 3 POST calls, 3 images. dall-e-3: 3 calls each with n=1. ComfyUI: 3 /prompt calls. Replicate: 3 predictions created, 3 images. fal.ai: 1 call, 4 images returned. Count 0 and 5: 'Count must be 1 to 4' with 0 requests.
- Command: `npx vitest run tests/unit/ai/image-adapters.test.ts -t TC-6`

### TC-7: Provider error messages

- Covers: AC-8
- Precondition: Mock server scripted per error case; a ComfyUI URL on a closed port
- Steps: Run generate against each case listed in AC-8: 401, 429, 503, OpenAI 400 moderation_blocked, Stability 403 moderation, Replicate failed with error 'NSFW', Replicate canceled, fal.ai 422 with detail, ComfyUI node_errors, ComfyUI execution_error, ComfyUI outputs without images, ComfyUI refused, download 404.
- Expected: Each rejects with exactly the message format in AC-8, including the provider's own text, and no unhandled rejection or retry happens.
- Command: `npx vitest run tests/unit/ai/image-adapters.test.ts -t TC-7`

### TC-8: 180 s timeout for sync requests and downloads

- Covers: AC-9
- Precondition: Fake timers; mock routes that respond after a delay or never
- Steps: OpenAI and Stability: a route that responds at 179 s, then one that never responds; advance 180 s. Replicate: a succeeded prediction whose output URL never responds; advance 180 s.
- Expected: The 179 s response succeeds. Hanging generation and hanging download reject with 'Request timed out after 180 s' at 180 s, not before.
- Command: `npx vitest run tests/unit/ai/image-adapters.test.ts -t TC-8`

### TC-9: Abort signal cancels remote job

- Covers: AC-7
- Precondition: Fake timers; mock jobs stay running for Replicate, fal.ai and ComfyUI
- Steps: Start generate with an AbortController, advance 10 s, call abort(), advance 1 s.
- Expected: Rejects with 'Canceled'. The cancel endpoint was called exactly once. No poll requests happen after abort.
- Command: `npx vitest run tests/unit/ai/image-adapters.test.ts -t TC-9`
