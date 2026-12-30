# SOC-24: Phase 5: Video upload and per-platform format, length and size checks

- Status: Implemented on 2026-12-30, on `main`
- Depends on: [SOC-13](SOC-13.md), [SOC-14](SOC-14.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Tools.** `ffmpeg-static` and `ffprobe-static` read videos and make posters. ffprobe-static's darwin arm64 file is really x86_64, so Apple Silicon needs Rosetta (see SOC-5).
- **Page limits.** Meta's page-videos reference states no limits, so the values 1.75 GB and 45 minutes come from its Event Videos page. They are in `src/main/media/video-rules.json`.
- **Packaging (AC-13)** is left to SOC-5: the two programs must be unpacked from the asar file. `unpackedPath` already expects that.

## Description

Upload mp4/mov/webm videos to the media library, read their metadata, and check them against per-platform rules before scheduling and again before publishing.

UPLOAD AND STORAGE
- Accepted containers are based on ffprobe format_name (plus major_brand to tell mov from mp4), never the file extension: mp4, mov, webm. Anything else is rejected with 'Unsupported format'. A file ffprobe cannot parse, or one with no video stream, is rejected with 'Cannot read video'. A renamed .avi -> .mp4 is rejected as 'Unsupported format'.
- No app-level file size cap; size limits come from the platform rules.
- Files are copied to userData/media/<sha256>.<ext>, same as SOC-13 images. If the sha256 already exists, the existing media row is reused and no second copy is made.
- The poster frame is extracted with ffmpeg-static at 1 s, or at 0 s for clips shorter than 1 s. It is saved to userData/media/posters/<sha256>.jpg.
- New migration adds media columns: video_codec, audio_codec (nullable), fps (real), poster_path, rotation (int). width/height store the DISPLAY size (see below). duration_sec (from SOC-13) stores raw seconds as a real.
- On any rejection, no DB row and no copied file or poster may remain. Partial files are deleted.
- Display size: take coded width/height from ffprobe. Then apply the sample aspect ratio (display width = width * SAR) and rotation (the 'rotate' tag or the display matrix side data). A rotation of ±90/270 swaps width and height. So a portrait phone clip coded 1920x1080 with rotation 90 is stored and shown as 1080x1920.

RULES CONFIG (src/main/media/video-rules.json)
- Each rule has: id, platform, accountType, postKind, sourceUrl (https link to the Meta doc), and limits.
- limits fields: containers[], videoCodecs[], audioCodecs[], minDurationSec, maxDurationSec, maxSizeBytes, minAspectRatio, maxAspectRatio, minWidth, maxFps. All are optional, but limits must be non-empty. Numbers must be numeric.
- Rules shipped: facebook/page/video, instagram/business/reel, threads/profile/video. Values are taken from current Meta docs at implementation time, with a source link per rule.
- Tests can inject a rules file through the SMM_VIDEO_RULES_PATH env var, set by the test harness in code. It is only honored when the app is not packaged.

RULE KEY AND MAPPING
- The key is (platform, accountType, postKind). Target mapping:
  - Facebook page target with a video -> facebook/page/video.
  - Instagram target with a video -> instagram/business/reel.
  - Threads target with a video -> threads/profile/video.
  - Facebook personal profile target -> the facebook/page/video rule, with every violation downgraded to severity 'warning'.
- checkVideo(media, target) returns { ok, violations: [{ code, severity: 'error'|'warning', message }] }. ok is false only when there is at least one 'error'.
- No rule for the key -> one error violation 'No video rules for <platform>/<accountType>/<postKind>' (fail safe).
- Post-shape checks for Facebook page targets (SOC-29 cannot send these):
  - more than one video -> 'Facebook pages allow only one video per post'
  - a video mixed with photos -> 'Facebook pages cannot mix a video with photos in one post'
  - For personal profiles these are warnings.

MESSAGE TEMPLATES
- Duration: 'Duration <actual> exceeds <max>' / 'Duration <actual> is below <min>'. Compare raw seconds. Display m:ss under 1 h and h:mm:ss from 1 h, rounded to the nearest second. If actual and limit round to the same text, show both with the fewest decimals (1 to 3) that make them differ, e.g. 'Duration 1:30.4 exceeds 1:30.0'.
- Size: 'Size <actual> exceeds <max>', in MB or GB (base 1024, one decimal), e.g. 'Size 312.5 MB exceeds 300.0 MB'.
- Aspect ratio: 'Aspect ratio <r> is outside <min> to <max>', with ratio = display width / display height to 2 decimals.
- Video codec: 'Video codec <c> is not allowed (allowed: <list>)'. Audio codec: 'Audio codec <c> is not allowed (allowed: <list>)'.
- Container: 'Container <c> is not allowed (allowed: <list>)'.
- Width: 'Width <w> px is below <min> px'.
- Frame rate: 'Frame rate <f> fps exceeds <max> fps' (f with up to 2 decimals, trailing zeros trimmed).

WHERE CHECKS RUN
- Library: the item shows duration, display resolution, video codec, size and poster.
- Editor: shows the violations and warnings of the resolved content next to each selected target.
- Shared schedule/queue service: one gate used by every scheduling path: editor Schedule, calendar drops of drafts (SOC-30), Excel import with schedule_time (SOC-19), bulk reschedule (SOC-33) and addToQueue (SOC-27).
  - It runs checkVideo on resolveContent(post, account) per target, so per-account overrides (SOC-18) are respected.
  - Targets with an error stay draft and get the violation. Other targets of the same post schedule normally.
  - Excel import creates the post as draft and lists the violation in the error report.
- Media change after scheduling (SOC-26 auto-attach, SOC-18 override edit): the service re-checks the post's scheduled targets. Failing ones go back to draft with the violation and an error log entry.
- Publisher: re-checks right before publishing. On an error violation, the target becomes failed with the violation message, no Graph API call is made, and no retry is scheduled.

PACKAGING (extends SOC-5)
- ffmpeg-static and ffprobe-static are listed in asarUnpack. The binary path resolver replaces 'app.asar' with 'app.asar.unpacked' when packaged.
- ffprobe-static ships all platform binaries. The build keeps only bin/<target platform>/<target arch>.
- ffmpeg-static downloads only the host binary at install. A builder afterPack hook (scripts/fetch-ffmpeg.js) re-fetches it for the target platform/arch (npm_config_platform / npm_config_arch), so the arm64 and x64 .dmg each ship the right binary from one runner.
- The FFmpeg license notice ships at resources/licenses/FFmpeg-LICENSE.txt via extraResources.

TEST NUMBERING
TC ids are grouped by test file:
- TC-1x: video-upload e2e / builder-config
- TC-2x: video-rules
- TC-3x: video-import
- TC-25: queue-rules
- TC-26: publisher

## Workflow

Several states and branches: upload accept/reject, per-target pass/warn/block at schedule time, re-check on media change, and a final publisher check that fails without retry.

```mermaid
flowchart TD
  U[Upload file] --> P{ffprobe format_name ok?}
  P -- no --> R[Reject: Unsupported format / Cannot read video, no row, no file]
  P -- yes --> S[Copy to media/sha256, poster, metadata row]
  S --> E[Editor: target selected]
  E --> G[Schedule service gate: checkVideo on resolveContent per target]
  G -- error --> D[Target stays draft, violation shown]
  G -- warning only / pass --> SC[Target scheduled]
  SC --> M{Media changed?}
  M -- yes, now fails --> D
  M -- no --> PUB[Publisher re-check]
  PUB -- error --> F[Failed with violation, no retry]
  PUB -- pass --> OK[Publish]
```

## Acceptance criteria

### AC-1

- **Given** a 30 s 1080x1920 h264 mp4
- **When** it is uploaded
- **Then** the library item shows '0:30', '1080x1920', 'h264' and the file size in MB, and its poster image has loaded (naturalWidth > 0)

### AC-2

- **Given** a rule with maxDurationSec 90
- **When** a 120 s video is checked
- **Then** the result has exactly one error with message 'Duration 2:00 exceeds 1:30'

### AC-3

- **Given** a real .avi file, an .avi renamed to .mp4, or a truncated mp4
- **When** it is uploaded
- **Then** the first two are rejected with 'Unsupported format', the truncated mp4 with 'Cannot read video', and no media row, copied file or poster remains

### AC-4

- **Given** an injected rules file where facebook/page/video has maxDurationSec 3, and a post with a 5 s video targeting a fanpage
- **When** the user clicks Schedule in the editor
- **Then** the violation 'Duration 0:05 exceeds 0:03' is shown next to that fanpage target and its status in the DB stays draft

### AC-5

- **Given** the shipped rules config
- **When** it is loaded
- **Then** every rule has platform, accountType, postKind, a non-empty limits object whose numeric fields are finite numbers, and a sourceUrl that parses as an https URL; the keys facebook/page/video, instagram/business/reel and threads/profile/video exist

### AC-6

- **Given** targets of different account types
- **When** checkVideo maps them to rule keys
- **Then** fanpage -> facebook/page/video, Instagram -> instagram/business/reel, Threads -> threads/profile/video, and a key with no rule returns the error 'No video rules for <platform>/<accountType>/<postKind>'

### AC-7

- **Given** a Facebook personal profile target and a video that breaks a facebook/page/video limit
- **When** it is checked and scheduled
- **Then** the violations are returned with severity 'warning', ok is true, the editor shows them as warnings, and scheduling succeeds

### AC-8

- **Given** a post whose resolved content for one target fails a rule
- **When** it is scheduled through the editor, a calendar drop, Excel import with schedule_time, bulk reschedule or addToQueue, or its media is changed after scheduling
- **Then** that target stays (or returns to) draft with the violation, other passing targets are scheduled, and a per-account override video is checked instead of the base video

### AC-9

- **Given** a scheduled fanpage target whose video now fails a rule
- **When** the publisher picks it up
- **Then** the target becomes failed with the violation message, no Graph API request is sent and no retry is scheduled

### AC-10

- **Given** ffprobe output with a rotate tag 90, a display matrix rotation -90, or a SAR of 4:3
- **When** metadata is parsed
- **Then** the stored display size is swapped for ±90 rotation (1920x1080 coded -> 1080x1920) and width is scaled by SAR (1440x1080 at SAR 4:3 -> 1920x1080)

### AC-11

- **Given** rules with containers, videoCodecs, audioCodecs, size, aspect ratio, minWidth and maxFps limits
- **When** a video breaks each limit
- **Then** each violation uses the exact template from the spec, and the container is taken from ffprobe format_name, not the extension

### AC-12

- **Given** a valid video
- **When** it is uploaded twice
- **Then** one file exists at userData/media/<sha256>.<ext>, a poster at userData/media/posters/<sha256>.jpg, one media row with video_codec, audio_codec, fps, poster_path, rotation, width, height, duration_sec filled, and the second upload reuses that row

### AC-13

- **Given** the electron-builder config
- **When** it is inspected
- **Then** asarUnpack includes ffmpeg-static and ffprobe-static, the afterPack hook fetch-ffmpeg is registered and maps x64/arm64 targets to the matching ffmpeg arch, the path resolver returns an app.asar.unpacked path when packaged, and the FFmpeg license file is in extraResources

### AC-14

- **Given** a Facebook page target with two videos, or a video plus a photo
- **When** it is checked
- **Then** it returns the error 'Facebook pages allow only one video per post' or 'Facebook pages cannot mix a video with photos in one post'; for a personal profile target the same messages are warnings

## Test cases

### TC-1: Video upload shows metadata and poster

- Covers: AC-1
- Precondition: Fixture 30 s 1080x1920 h264 mp4
- Steps: Upload the fixture in Media; open the item details; read the text values; evaluate poster img naturalWidth; save screenshot
- Expected: Text contains '0:30', '1080x1920', 'h264' and the size in MB; poster naturalWidth > 0
- Command: `npx playwright test tests/e2e/video-upload.spec.ts -g TC-1`

### TC-2: Duration violation exact message

- Covers: AC-2
- Precondition: Metadata fixture with duration 120 s; rule maxDurationSec 90
- Steps: Call checkVideo
- Expected: ok false, exactly one error, message === 'Duration 2:00 exceeds 1:30'
- Command: `npx vitest run tests/unit/media/video-rules.test.ts -t TC-2`

### TC-3: Rejected video files leave nothing behind

- Covers: AC-3, AC-11
- Precondition: Fixtures: real avi, avi renamed to .mp4, truncated mp4; temp userData
- Steps: Import each through the media service
- Expected: 'Unsupported format', 'Unsupported format', 'Cannot read video'; media table row count unchanged; userData/media and posters contain no new files
- Command: `npx vitest run tests/unit/media/video-import.test.ts -t TC-3`

### TC-4: Editor scheduling blocked by injected Facebook rule

- Covers: AC-4
- Precondition: App launched with SMM_VIDEO_RULES_PATH pointing to a rules file with facebook/page/video maxDurationSec 3; a fanpage account; a post with a 5 s video
- Steps: Select the fanpage target, click Schedule, save screenshot, query the target status in the DB
- Expected: 'Duration 0:05 exceeds 0:03' shown next to the fanpage target; DB status is draft
- Command: `npx playwright test tests/e2e/video-upload.spec.ts -g TC-4`

### TC-5: Rules config complete and valid

- Covers: AC-5
- Precondition: Shipped video-rules.json
- Steps: Load the config and validate each rule
- Expected: All fields present; limits non-empty with finite numbers; sourceUrl parses with protocol https:; the three required keys exist
- Command: `npx vitest run tests/unit/media/video-rules.test.ts -t TC-5`

### TC-10: Packaging of ffmpeg and ffprobe

- Covers: AC-13
- Precondition: electron-builder config and scripts/fetch-ffmpeg.js
- Steps: Read the config; call the arch mapping of the hook for x64 and arm64; call the path resolver with app.isPackaged true
- Expected: asarUnpack covers both packages; afterPack hook registered; x64->x64, arm64->arm64; resolved path contains app.asar.unpacked; FFmpeg-LICENSE.txt in extraResources
- Command: `npx vitest run tests/unit/build/builder-config.test.ts -t TC-10`

### TC-11: Personal profile shows warnings but schedules

- Covers: AC-7
- Precondition: Injected rules with facebook/page/video maxDurationSec 3; a personal profile account; a post with a 5 s video
- Steps: Select the profile target, click Schedule, save screenshot, query the DB
- Expected: Warning 'Duration 0:05 exceeds 0:03' shown with warning style; DB status is scheduled
- Command: `npx playwright test tests/e2e/video-upload.spec.ts -g TC-11`

### TC-20: Duration display rounding

- Covers: AC-2
- Precondition: Rules max 90 s and min 3 s; metadata 90.4 s, 90.04 s, 29.97 s, 3725 s, 2.6 s
- Steps: Call checkVideo and the duration formatter
- Expected: 'Duration 1:30.4 exceeds 1:30.0'; 'Duration 1:30.04 exceeds 1:30.00'; 29.97 s formats as '0:30'; 3725 s formats as '1:02:05'; 2.6 s gives 'Duration 0:02.6 is below 0:03.0'
- Command: `npx vitest run tests/unit/media/video-rules.test.ts -t TC-20`

### TC-21: All violation message templates

- Covers: AC-11
- Precondition: Rule with containers [mp4, mov], videoCodecs [h264, hevc], audioCodecs [aac], maxSizeBytes 300 MB, aspect 0.50-0.60, minWidth 540, maxFps 60
- Steps: Check metadata for webm/vp9/opus, 312.5 MB, 1.78 ratio, width 480, 120 fps
- Expected: Exact messages: 'Container webm is not allowed (allowed: mp4, mov)', 'Video codec vp9 is not allowed (allowed: h264, hevc)', 'Audio codec opus is not allowed (allowed: aac)', 'Size 312.5 MB exceeds 300.0 MB', 'Aspect ratio 1.78 is outside 0.50 to 0.60', 'Width 480 px is below 540 px', 'Frame rate 120 fps exceeds 60 fps'
- Command: `npx vitest run tests/unit/media/video-rules.test.ts -t TC-21`

### TC-22: Rule key mapping and missing rule

- Covers: AC-6
- Precondition: Targets for fanpage, Instagram, Threads, and a fake platform 'x' with no rule
- Steps: Call the key mapper and checkVideo
- Expected: Keys facebook/page/video, instagram/business/reel, threads/profile/video; fake target returns error 'No video rules for x/page/video'
- Command: `npx vitest run tests/unit/media/video-rules.test.ts -t TC-22`

### TC-23: Personal profile violations are warnings

- Covers: AC-7
- Precondition: facebook/page/video maxDurationSec 90; 120 s metadata; personal profile target
- Steps: Call checkVideo
- Expected: ok true; one violation with severity 'warning' and message 'Duration 2:00 exceeds 1:30'
- Command: `npx vitest run tests/unit/media/video-rules.test.ts -t TC-23`

### TC-24: Facebook post shape violations

- Covers: AC-14
- Precondition: Content with two videos; content with one video and one photo
- Steps: Check for a fanpage target and for a personal profile target
- Expected: Fanpage: errors 'Facebook pages allow only one video per post' and 'Facebook pages cannot mix a video with photos in one post'; profile: same messages as warnings
- Command: `npx vitest run tests/unit/media/video-rules.test.ts -t TC-24`

### TC-25: Schedule service blocks on every path

- Covers: AC-8
- Precondition: In-memory DB; injected rule max 3 s; post with two fanpage targets; target A has an override with a 5 s video, target B uses the base 2 s video
- Steps: Call the gate through the editor, calendar-drop, excel-import, bulk-reschedule and addToQueue entry points; then schedule a passing post and replace its media with a 5 s video
- Expected: On each path A stays draft with the violation and B is scheduled; reversed (base fails, override passes) A is scheduled; after the media change the scheduled target returns to draft with the violation and an error log entry
- Command: `npx vitest run tests/unit/scheduler/queue-rules.test.ts -t TC-25`

### TC-26: Publisher re-check fails without retry

- Covers: AC-9
- Precondition: Scheduled fanpage target whose video breaks the injected rule; mocked Graph client
- Steps: Run the publisher for the due target
- Expected: Status failed with the violation message; Graph client not called; no retry row or next attempt scheduled
- Command: `npx vitest run tests/unit/publish/facebook-publisher.test.ts -t TC-26`

### TC-30: Rotation and SAR applied to display size

- Covers: AC-10
- Precondition: ffprobe JSON fixtures: 1920x1080 with rotate tag 90; 1920x1080 with display matrix rotation -90; 1440x1080 with SAR 4:3; plus a real phone clip fixture with rotation metadata
- Steps: Parse each fixture; check the real clip against a reel rule with aspect 0.50-0.60
- Expected: 1080x1920, 1080x1920, 1920x1080; real clip stored as portrait and has no aspect ratio violation
- Command: `npx vitest run tests/unit/media/video-import.test.ts -t TC-30`

### TC-31: Storage path, columns and duplicate reuse

- Covers: AC-12
- Precondition: Temp userData; valid mp4 fixture
- Steps: Import the fixture twice
- Expected: One file media/<sha256>.mp4 and one poster posters/<sha256>.jpg; one row with video_codec, audio_codec, fps, poster_path, rotation, width, height, duration_sec set; second import returns the same id
- Command: `npx vitest run tests/unit/media/video-import.test.ts -t TC-31`
