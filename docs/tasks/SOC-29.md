# SOC-29: Phase 6: Auto-publish to Facebook fanpages via Graph API

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-8](SOC-8.md), [SOC-24](SOC-24.md), [SOC-28](SOC-28.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Code.** `src/main/facebook/publisher.ts`; the content comes from `src/main/posts/resolve-content.ts`.
- **Tested against a fake Graph API only**, never against a real page.

## Description

Fanpage publisher used by the scheduler (SOC-27/SOC-28). It publishes one claimed target and returns a result: {ok: true, postId, permalink} or {ok: false, retryable, code, message}. The SOC-27 retry policy (backoff 1/5/15 min, max 3 attempts) acts on that result. The publisher never retries by itself.

Config
- Graph version: read from Settings > Facebook (SOC-8, key facebook.graphVersion). The constant DEFAULT_GRAPH_VERSION is only the fallback when the setting is empty.
- Base URL (default https://graph.facebook.com), the clock, the HTTP client and the resumable threshold (default 100 MB) are injectable for tests.
- The page token is read from the secret store (SOC-5) for the target's account.

Content (from resolveContent, so per-account text and media variations from SOC-18 are used)
- Text and/or link, no media: POST /{page-id}/feed (message, link). A link-only post with no text is allowed.
- 1 photo: POST /{page-id}/photos (url or source, caption=message). Response has id and post_id.
- 2 or more photos: upload each with POST /{page-id}/photos published=false, then POST /{page-id}/feed with message and attached_media=[{media_fbid}...].
- 1 video: POST /{page-id}/videos with description=message. Files at or over the threshold use resumable upload: upload_phase=start (file_size) -> upload_session_id and video_id; upload_phase=transfer chunks with start_offset until the end; upload_phase=finish with description.
- Link plus photos or video: /photos, attached_media and /videos ignore link, so the link is appended to the message on a new line (not added again if the text already contains it).
- Video plus images, or more than one video: failed with "Facebook post cannot mix video and images or contain several videos", not retryable, no Graph call. (The editor should block this earlier; this is the safety net.)
- No text, no link and no media: failed with "Empty post", not retryable, no Graph call.

Permalink and stored ids
- /feed returns id: then GET /{post-id}?fields=permalink_url.
- Single /photos returns id and post_id: store post_id, then GET /{post_id}?fields=permalink_url.
- /videos returns a video id: store it, then GET /{video-id}?fields=permalink_url,post_id. A relative permalink_url is made absolute with https://www.facebook.com. post_id is stored when present.
- The publisher does not wait for video processing. The target is posted as soon as the upload (or finish phase) succeeds.
- If the permalink GET fails, the target is still posted with its id and permalink null, and a warning is logged. It is never retried, because the post already exists.

Pre-checks (failed, not retryable, no Graph call)
- Page token missing from the secret store: "Page token missing, reconnect the page". Account status becomes token_expired.
- A media file is missing on disk: "Media file missing: <file name>".

Error mapping
- Graph code 190: failed, not retryable. Account status becomes token_expired.
- Graph codes 1, 2, 4, 17, 32, 613 and HTTP 5xx: retryable.
- Network error before the request was sent (DNS failure, ENOTFOUND, EAI_AGAIN, ECONNREFUSED): retryable on any call.
- Timeout or connection reset during unpublished photo uploads or resumable start/transfer phases: retryable, because nothing is public yet.
- Timeout or connection reset after the final publish call was sent (/feed, single /photos, simple /videos, resumable finish): failed with "Unknown result, check the page", not retryable. This matches SOC-28, which never reposts when the result is unknown.
- Any other Graph error (for example 100, 200 permission, 368 policy block): failed with the Graph message and code, not retryable.

Multi-photo partial failure
- If one unpublished photo upload fails, the remaining uploads stop and /feed is not called. The error is classified with the rules above. Already uploaded unpublished photos are not reused; a retry uploads all photos again (unpublished photos are never visible on the page).

Token expired hold
- While an account has status token_expired, the scheduler does not claim its other scheduled targets. They stay scheduled (and show as overdue once their time passes, as in SOC-28) and publish normally after the page is reconnected. They do not fail one by one.

## Workflow

Async calls to an external system with content branches, error branches, retries and an account state change.

```mermaid
flowchart TD
  A[Target claimed] --> T{Page token in secret store?}
  T -->|no| TX[failed: token missing, account token_expired]
  T -->|yes| B[resolveContent with variations]
  B --> MF{Media files on disk?}
  MF -->|no| MX[failed: media file missing]
  MF -->|yes| C{Content type}
  C -->|empty| EX[failed: empty post]
  C -->|video + images or several videos| CX[failed: unsupported combination]
  C -->|text and/or link| F[POST page feed]
  C -->|1 photo| P[POST page photos, link appended to caption]
  C -->|several photos| M[Upload each photo published=false]
  M -->|one upload fails| R
  M -->|all ok| F2[POST page feed with attached_media]
  C -->|video| SZ{Size >= threshold?}
  SZ -->|no| V[POST page videos with description]
  SZ -->|yes| RS[Resumable start, transfer chunks, finish]
  F --> R{Result}
  P --> R
  F2 --> R
  V --> R
  RS --> R
  R -->|ok| PL[GET permalink_url]
  PL --> OK[posted with id and permalink, permalink null if GET fails]
  R -->|code 190| E[failed, account token_expired, other targets held]
  R -->|1, 2, 4, 17, 32, 613, 5xx, network before send, timeout in unpublished uploads or resumable start/transfer| RT[retryable: SOC-27 backoff]
  R -->|timeout or reset after final publish call sent| UK[failed: Unknown result, check the page]
  R -->|other code| FL[failed with Graph message and code]
```

## Acceptance criteria

### AC-1

- **Given** a text post with a link for a fanpage with a page token
- **When** it is published
- **Then** POST /{page-id}/feed is called with message, link and the page token on the Graph version from settings, then GET /{post-id}?fields=permalink_url; the target becomes posted with the id and permalink_url returned by the mock

### AC-2

- **Given** a post with 3 images and a link
- **When** it is published
- **Then** 3 POST /{page-id}/photos calls with published=false are made, then one /feed call with attached_media containing the 3 returned ids and the message ending with the link on a new line

### AC-3

- **Given** a post with one video under the resumable threshold
- **When** it is published
- **Then** one POST /{page-id}/videos is made with the post text as description, then GET /{video-id}?fields=permalink_url,post_id; the stored id is the video id, post_id is stored, the relative permalink is stored as an absolute https://www.facebook.com URL, and the target is posted without waiting for processing

### AC-4

- **Given** Graph returns error code 190
- **When** publishing a target of account A
- **Then** the result is {ok:false, retryable:false, code:190}, the target is failed, account A status becomes token_expired, and the scheduler does not claim A's other scheduled targets, which stay scheduled until A is reconnected

### AC-5

- **Given** Graph returns code 613, or HTTP 503, or code 1 or 2
- **When** publishing with the SOC-27 retry policy
- **Then** the publisher returns {ok:false, retryable:true, code}, and the target goes back to scheduled at now + 1 minute with attempt count 1

### AC-6

- **Given** account B has a text variation and a media variation
- **When** B's target is published
- **Then** the request uses B's variation text and B's media files, not the base text or base media

### AC-7

- **Given** a network failure
- **When** publishing
- **Then** ECONNREFUSED or ENOTFOUND on any call, or a timeout during an unpublished photo upload, returns retryable:true; a timeout or connection reset after the final /feed, /photos or /videos call was sent returns retryable:false and the target is failed with message 'Unknown result, check the page'

### AC-8

- **Given** Graph returns a non-mapped error such as code 200 or code 368
- **When** publishing
- **Then** the target is failed with the Graph error message and code, retryable:false

### AC-9

- **Given** the page token is missing from the secret store, or a media file is missing on disk
- **When** publishing
- **Then** no Graph call is made, the target is failed with 'Page token missing, reconnect the page' (account becomes token_expired) or 'Media file missing: <file name>', retryable:false

### AC-10

- **Given** a 3-image post where the second unpublished upload fails with HTTP 503
- **When** publishing, then retrying
- **Then** the third upload and /feed are not called, the result is retryable:true; on retry all 3 photos are uploaded again

### AC-11

- **Given** a video at or above the resumable threshold (set to 1 KB in the test)
- **When** it is published
- **Then** the publisher calls upload_phase=start with file_size, then transfer calls with increasing start_offset until the whole file is sent, then finish with the description; the target is posted with the video id

### AC-12

- **Given** a post with video plus images, two videos, or no text, link and media
- **When** publishing
- **Then** no Graph call is made and the target is failed, retryable:false, with 'Facebook post cannot mix video and images or contain several videos' or 'Empty post'

### AC-13

- **Given** the post was created but GET permalink_url fails
- **When** publishing
- **Then** the target is posted with the id, permalink null, and a warning is logged; it is not retried

## Test cases

### TC-1: Publish text and link

- Covers: AC-1
- Precondition: Mock Graph returns id '123_456' for /feed and a permalink_url for the GET; setting facebook.graphVersion=v99.0
- Steps: Publish the target
- Expected: /v99.0/{page-id}/feed called with message, link, page token; stored id '123_456' and permalink equal to the mock values; status posted
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-1:`

### TC-2: Publish multiple photos with link

- Covers: AC-2
- Precondition: Mock Graph returns photo ids p1, p2, p3
- Steps: Publish a 3-image post with a link
- Expected: 3 published=false uploads, then /feed with attached_media [p1,p2,p3] and the link appended to the message
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-2:`

### TC-3: Publish small video

- Covers: AC-3
- Precondition: Mock Graph, fixture mp4 under the threshold; GET returns relative permalink_url and post_id
- Steps: Publish video post
- Expected: /videos called once with description; stored video id and post_id from mock; permalink is absolute https://www.facebook.com URL; posted with no status polling
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-3:`

### TC-4: Expired token holds the account

- Covers: AC-4
- Precondition: Mock returns code 190; account A has 2 more scheduled due targets
- Steps: Publish the first target, then run a scheduler tick
- Expected: First target failed with retryable false; account A token_expired; the other 2 targets are not claimed and stay scheduled; after setting A back to active a tick claims them
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-4:`

### TC-5: Retryable Graph errors

- Covers: AC-5
- Precondition: Mock returns 613, then HTTP 503, then code 1, then code 2 on separate targets; fake clock; SOC-27 policy
- Steps: Publish each target and apply the retry policy
- Expected: Each result is {ok:false, retryable:true, code}; each target is scheduled at now + 1 minute with attempt count 1
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-5:`

### TC-6: Text and media variation used

- Covers: AC-6
- Precondition: Post with base text and base image; account B has override text and an override image
- Steps: Publish B's target
- Expected: Request has B's text as caption and uploads B's image file, not the base ones
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-6:`

### TC-7: Network error split

- Covers: AC-7
- Precondition: Mock HTTP client throws ECONNREFUSED on /feed; then a timeout on an unpublished photo upload; then a timeout after /feed was sent; then a connection reset after /videos was sent
- Steps: Publish one target per case
- Expected: ECONNREFUSED and photo-upload timeout are retryable:true; /feed timeout and /videos reset are failed, retryable:false, message 'Unknown result, check the page'
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-7:`

### TC-8: Other Graph errors fail with message

- Covers: AC-8
- Precondition: Mock returns code 200 with a permission message, then code 368 with a policy message
- Steps: Publish two targets
- Expected: Both failed, retryable:false, stored error contains the Graph code and message
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-8:`

### TC-9: Missing token or missing media file

- Covers: AC-9
- Precondition: Secret store has no token for account C; post for account D references a deleted file
- Steps: Publish C's target and D's target
- Expected: No HTTP calls; C failed 'Page token missing, reconnect the page' and C is token_expired; D failed 'Media file missing: <file name>'; both retryable:false
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-9:`

### TC-10: Partial multi-photo upload failure

- Covers: AC-10
- Precondition: Mock returns 503 for the second unpublished upload on the first run, success on the second run
- Steps: Publish, then publish again
- Expected: First run: 2 upload calls, no /feed, retryable:true. Second run: 3 upload calls then /feed
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-10:`

### TC-11: Resumable video upload

- Covers: AC-11
- Precondition: Threshold injected as 1 KB; fixture video of 3 KB; mock returns session id, video id and next offsets
- Steps: Publish the video post
- Expected: Calls in order: start with file_size, transfer calls with increasing start_offset covering all bytes, finish with description; posted with the video id
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-11:`

### TC-12: Unsupported content combinations

- Covers: AC-12
- Precondition: Three posts: video plus image, two videos, empty; plus a link-only post with no text
- Steps: Publish each
- Expected: First three: no HTTP calls, failed with the defined messages, retryable:false. Link-only post: /feed called with link and no message
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-12:`

### TC-13: Permalink lookup fails

- Covers: AC-13
- Precondition: Mock /feed succeeds, GET permalink returns HTTP 500
- Steps: Publish
- Expected: Target posted with id, permalink null, a warning log entry, no retry scheduled
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-13:`
