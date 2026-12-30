# Requirements and decisions

## Original request

Build a desktop Social Media Manager app (Windows + macOS) for a single user to manage many Facebook fanpages and personal profiles at once, later Threads and Instagram. Full plan is in TODO.md at the repo root; split it into tasks following its phases.

Stack: Electron + React + TypeScript, SQLite for local data, OS keychain for tokens and API keys. Packaged as .exe and .dmg with auto-update.

Phases:
0. Foundation: project setup, SQLite database, secure key storage, packaging, base UI (sidebar: Accounts, Posts, Calendar, Media, Settings).
1. Accounts: fanpages via Facebook Login + Graph API; personal profiles as isolated browser sessions; groups/tags; account health (token expired, logged out, checkpoint).
2. Multi-session browser: one persistent isolated session per account (session.fromPartition), side-by-side tabs, optional per-session proxy and user agent. Personal profiles use semi-automatic posting only: the app opens the composer, fills text and attaches media, the user clicks Post. The app never clicks Post by itself.
3. Post creation: editor (text, media, link, target accounts); LLM generation with editable prompt templates; Excel import with template, validation and error report; a ready-made prompt users can paste into any chatbot to produce the Excel file; per-account variations.
4. Images: upload + media library; generation with editable prompt; regenerate/pick; crop/resize per platform.
5. Video: upload; generation with editable prompt as long-running jobs with progress; format/length/size checks per platform.
6. Scheduling: calendar (drag and drop); per-account queue with daily limits and spacing; auto-publish fanpages via Graph API; reminders + assisted flow for personal profiles; post status (draft, scheduled, posted, failed) with retry and error log. Scheduler runs only while the app is open (tray icon); posts missed while closed show as "overdue" on next start.
7. Later: Instagram, Threads, platform abstraction for new networks.

AI providers (LLM, image, video) are all pluggable and set up by the user (API key, model, base URL), with "Test connection" and a default provider:
- LLM: Claude, OpenAI, Gemini, OpenRouter, DeepSeek, Groq, Ollama, LM Studio, any OpenAI-compatible endpoint.
- Image: e.g. OpenAI Images, Google Imagen, Stability AI, Replicate, fal.ai, local ComfyUI / Stable Diffusion.
- Video: e.g. Google Veo, Runway, Kling, Luma, Replicate, fal.ai.

Cross-cutting: settings, logs and basic analytics, export/backup, tests for import, scheduler and publishing.

Decisions: single user, local only (no login, no server, no team features).

## Questions answered

### 1. General

Which test tools should the tasks use? Each test case needs a single command that can run by itself.

**Answer:** Vitest for unit tests + Playwright for Electron UI (npx vitest run / npx playwright test)

### 2. General

target.md mentions a Telegram bot that reminds you to post, but TODO.md does not. Should we include it?

**Answer:** Yes, as an optional reminder channel in Phase 6

### 3. General

Facebook Login needs a Meta App ID, and publishing to pages needs Meta app review. With no server, whose Meta app do we use?

**Answer:** You enter your own Meta App ID in Settings (app in dev mode works for pages you admin)

### 4. General

Which UI languages do you want?

**Answer:** English + Vietnamese, switch in Settings

### 5. General

Where should auto-update get releases from, and should builds be code-signed?

**Answer:** GitHub Releases, unsigned for now (signing added later)

### 6. General

How many AI providers should the first version implement?

**Answer:** All listed LLMs; image: OpenAI, Stability, Replicate, fal.ai, ComfyUI; video: Veo, Replicate, fal.ai. Others later

### 7. General

Should export/backup include saved tokens and API keys?

**Answer:** No secrets by default; optional, encrypted with a password you choose

### 8. General

Which package manager should the project use?

**Answer:** npm

### 9. SOC-5

electron-updater can only read GitHub Releases without a token if the repository (github.com/VyNguyen0102/SocialMedia) is public. Shipping a token inside the app is unsafe. Where should releases live?

**Answer:** Keep code private; publish releases to a separate public repo

### 10. SOC-7

What should happen to an account's posts when the account is deleted? post_targets (SOC-14), publish_attempts (SOC-27) and stats (SOC-34) will point to it. Scheduled posts could fail or be lost without warning.

**Answer:** Block delete while the account has scheduled/due targets; delete its draft targets; keep posted history with the account name

### 11. SOC-7

How should search match names? Vietnamese names have diacritics. SQLite LIKE is case-insensitive only for ASCII, so 'Đ' would not match 'đ'.

**Answer:** Unicode case-insensitive and accent-insensitive ('cafe' matches 'Cà Phê')

### 12. SOC-12

Chromium (and so Electron's session.setProxy) cannot authenticate to SOCKS5 proxies. 'socks5 with username/password' as written cannot work. What should the app do?

**Answer:** Allow socks5 only without auth; block saving socks5 with credentials and show a clear field error

### 13. SOC-12

Fanpages talk to the Graph API from the main process (SOC-8, SOC-10, SOC-29), not through the browser session, so they would skip the proxy. Should an account's proxy also apply to its API calls?

**Answer:** Browser sessions only (personal profiles and any tab or login window in that partition); API calls go direct

### 14. SOC-13

Delete is blocked only 'when used by a scheduled post'. But a missing file also breaks targets that are publishing, due (personal waiting for user), overdue or failed (retry). It also breaks drafts and per-account overrides (SOC-18). Which targets should block delete, and what happens to drafts and posted history?

**Answer:** Block if any target that is not posted or skipped uses it; remove it from drafts after a warning; posted history keeps a 'deleted media' placeholder

### 15. SOC-15

How should selector updates reach users? Facebook changes its page layout often.

**Answer:** Bundled JSON plus a user-editable override file in userData

### 16. SOC-17

What should {{account_name}} become in a post template? One generation is one request, and target accounts are optional and can be many. With 0 or 3 targets, the value is undefined. Per-account rewriting is already handled by SOC-18.

**Answer:** Remove {{account_name}} from post templates (SOC-18 covers per-account text)

### 17. SOC-17

What should happen when the LLM returns valid JSON but a different number of posts than requested? For example, 3 or 8 when count is 5, or an empty array.

**Answer:** Accept 1..count items, drop extras, and show 'Got 3 of 5'; an empty array counts as invalid

### 18. SOC-18

What happens when 'Generate variations with AI' runs and some accounts already have overrides (e.g. ones the user edited by hand)?

**Answer:** Overwrite only after a confirm dialog that lists the affected accounts

### 19. SOC-20

The panel has no date fields, so the chatbot will make up schedule_time values. These dates may be in the past or break the queue rules. How should the prompt handle schedule_time?

**Answer:** Add optional start and end dates; if they are empty, tell the chatbot to leave schedule_time blank

### 20. SOC-22

With per-account variations (SOC-18), the editor has a base tab and a 'Customize' tab for each account. Where do picked images go when the dialog is opened from the editor?

**Answer:** To the tab that is open (base or account override)

### 21. SOC-23

react-easy-crop has no free-form crop box. Its box always has a fixed aspect ratio; the user can only pan and zoom. So the 'Free' preset and AC-2 (crop a 500x300 region) cannot be built with this library as written. Which approach should we use?

**Answer:** Use react-image-crop for all presets (aspect lock plus free resize)

### 22. SOC-23

Animated GIF/WebP (allowed by SOC-13): sharp keeps only the first frame unless animated:true is set. What should cropping do?

**Answer:** Crop the first frame only and show a notice

### 23. SOC-24

Personal Facebook profiles have no rule in the config. The rules cover only Facebook page video, Instagram reels and Threads video, and AC-4 only covers fanpages. What should checkVideo do for a personal-profile target? The user posts those by hand in the composer (SOC-15/SOC-31).

**Answer:** Use the Facebook page rules as warnings only, never block

### 24. SOC-25

The request names Google Veo, Runway, Kling, Luma, Replicate and fal.ai as video providers. This task adds only Veo, Replicate and fal.ai. Should Runway, Kling and Luma get their own adapters?

**Answer:** Keep 3 adapters; Kling and Luma models run through Replicate/fal.ai, document this in Settings

### 25. SOC-26

Which post should the finished video attach to, and when? A job takes minutes and survives restarts (SOC-25), so by the time it finishes the post may be unsaved (no id yet), closed, deleted, already scheduled or posted, or open with unsaved edits that would overwrite the attachment on save.

**Answer:** Save the post as a draft before starting; store post_id on the job; attach only if the post exists and is draft/scheduled; otherwise keep the video in the library and show 'Post no longer editable'

### 26. SOC-27

Where should addToQueue put a new post: in the earliest free gap from now on, or after the account's last queued post?

**Answer:** After the last queued post (append)

### 27. SOC-28

The 5-minute overdue rule runs only on start and on resume from sleep. After a long Pause (AC-7), or a sleep the app did not detect, Resume would auto-publish posts that are hours late. Where should the 5-minute rule apply?

**Answer:** Apply it in every tick: any target more than 5 min late becomes overdue instead of being published

### 28. SOC-30

Which target statuses can be dragged on the calendar? The spec only allows 'scheduled' and blocks 'posted'. It says nothing about overdue, failed, due, publishing and skipped. SOC-28 gives overdue items a 'Reschedule' action, and SOC-33 has retry, so moving overdue or failed items on the calendar seems expected.

**Answer:** scheduled, overdue and failed can be dragged (drop sets scheduled); due, publishing, posted and skipped are locked

### 29. SOC-30

A draft is dropped on the calendar and it has several targets (AC-5). One target breaks a queue rule, for example its account's day is full. What should happen?

**Answer:** All or nothing: reject the whole drop and list each failing account with its suggested slot

### 30. SOC-31

What starts the 24 h before a due item becomes overdue? 'No action for 24 h' is unclear. Snooze counts as an action, so repeated snoozing could keep an item due forever. Opening the assisted flow and then leaving it is also unclear.

**Answer:** 24 h from scheduled time, snooze and open do not extend it

### 31. SOC-32

Vietnam has blocked Telegram since 2025, and the earlier decision says API calls go direct with no proxy. For many users here, sends to api.telegram.org will just time out. How should the app reach Telegram?

**Answer:** Use Electron net (follows system proxy/VPN) plus an optional proxy URL in Telegram settings

### 32. SOC-35

The spec does not say what happens to secrets when a backup without secrets is restored. The DB is replaced, so every current page token, API key and proxy password is lost, and fanpages stay 'ok' with no token. What should happen?

**Answer:** Keep current secrets that match restored rows by (owner_type, owner_id, name); mark fanpages with no token as token_expired

### 33. SOC-11

Which accounts get an 'Open' button and a browser tab? A fanpage (SOC-8) has a page token and no logged-in web session, so a tab for it would just show the Facebook login page. SOC-8 logs in through a shared login partition, not a partition per page.

**Answer:** Personal profiles only; fanpages get no Open button

### 34. SOC-11

Each tab is a separate Chromium renderer, and Facebook uses about 300-500 MB per tab. A user with many profiles who restores 20 tabs at startup would load all of them at once. How should the app handle many tabs?

**Answer:** Restore all tabs, but load only the tabs shown in panes; other tabs load on first focus

### 35. SOC-37

How should local media reach Instagram? Instagram downloads media from a public URL. The spec leaves this to 'unpublished page photos or a temporary host chosen during implementation'. Unpublished page photos only work for images, not reels or video. A localhost URL cannot work, and a third-party host makes the user's files public on someone else's server. This is the riskiest part of the task, and no AC or test covers it.

**Answer:** Images as unpublished photos on the linked page (deleted after publish); videos via Instagram resumable upload (upload_type=resumable). No third-party host

### 36. SOC-37

Instagram has no link field, and links in captions cannot be clicked. What should happen to post.link (SOC-14) for Instagram targets?

**Answer:** Append the link to the caption and show a warning in the editor

### 37. SOC-38

The Threads API only accepts media as a public URL (image_url / video_url). It cannot take an upload from a local file. All our media is local (userData/media). SOC-37 plans to host Instagram media as unpublished photos on the linked Facebook page, but a Threads account may have no linked page. Without a public host, image, video and carousel posts cannot work. How should local files reach Threads?

**Answer:** One shared media-host module for Instagram and Threads: user-configured S3-compatible bucket (S3/R2) with presigned URLs, deleted after publish

### 38. SOC-19

Queue rule conflicts on import are not defined. SOC-27 sets daily limits (default 5), 60 min spacing and a posting window. A file can easily put 10 posts on one account on the same day or at 03:00. schedule() returns the next free slot. What should import do with a row whose schedule_time breaks the rules?

**Answer:** Mark the row invalid with the reason and the suggested next free slot

### 39. SOC-20

Which output should the chatbot prompt ask for? SOC-19 imports .xlsx only, and post text with line breaks does not paste cleanly into Excel.

**Answer:** Tab-separated text in a code block, plus a 'Paste answer' box in the import dialog that parses it and runs the SOC-19 validator

### 40. SOC-35

The spec of SOC-35 still has 1 open point after 5 reviews. Let Claude keep improving it, or build it as it is?

**Answer:** Fix as suggested

### 41. SOC-36

The spec of SOC-36 still has 4 open points after 5 reviews. Let Claude keep improving it, or build it as it is?

**Answer:** Fix as suggested

### 42. SOC-35

Every restore makes a full raw copy of media/ and keeps the newest 3. With videos this can be many GB each. Together with the extracted temp copy, a restore can need about 3x the media size in free disk, and there is no free-space check. How should disk space be handled?

**Answer:** Keep 3 auto-backups and check free space before step 1 and step 5
