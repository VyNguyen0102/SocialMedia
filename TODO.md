# TODO — Social Media Manager (desktop app)

Goal: one desktop app (Windows + macOS) to manage many Facebook fanpages and personal profiles at once, later Threads and Instagram. Content can be written by an LLM or imported from Excel; images and videos can be uploaded or generated.

## Phase 0 — Foundation
- [ ] Pick the stack. Recommended: **Electron + React + TypeScript** (Electron gives one isolated browser session per account via `session.fromPartition`, which the personal-profile flow needs)
- [ ] Local database (SQLite) for accounts, posts, media, schedules and settings
- [ ] Secure storage for tokens and API keys (OS keychain)
- [ ] Build and package for Windows (.exe) and macOS (.dmg), with auto-update
- [ ] Base UI layout: sidebar (Accounts, Posts, Calendar, Media, Settings)

## Phase 1 — Account management
- [ ] Data model: platform (Facebook / Threads / Instagram), type (fanpage / personal), name, avatar, status
- [ ] Connect fanpages via Facebook Login + Graph API (page access tokens)
- [ ] Add personal profiles as **browser sessions** (one isolated, persistent session per profile)
- [ ] Group / tag accounts (e.g. by client or topic)
- [ ] Show account health: token expired, session logged out, checkpoint

## Phase 2 — Multi-session browser
- [ ] Built-in browser tab per account with its own cookies and storage
- [ ] Open several accounts side by side, switch quickly
- [ ] Remember login across restarts
- [ ] Optional per-session proxy and user agent
- [ ] Assisted posting for personal profiles: open the composer, fill text, attach media; user checks and clicks Post
  - Decision: personal profiles are **semi-automatic only**. The app never clicks Post by itself (full automation breaks Facebook's terms and risks bans).

## Phase 3 — Post creation
- [ ] Post editor: text, images, video, link, target accounts
- [ ] **LLM generation** (only if the user sets up an LLM): editable prompt templates, generate one or many posts from a topic
- [ ] Pluggable LLM providers, user configures their own (API key, model, base URL):
  - Claude (Anthropic), OpenAI, Google Gemini
  - OpenRouter, DeepSeek, Groq
  - Local: Ollama, LM Studio
  - Any OpenAI-compatible endpoint (custom base URL)
- [ ] "Test connection" button and a default provider choice in Settings
- [ ] **Excel import**: defined column format, downloadable template, validation with error report
- [ ] Ship a ready-made prompt users can paste into any chatbot to produce the Excel file themselves
- [ ] Per-account variations of the same post

## Phase 4 — Images
- [ ] Upload own images; media library
- [ ] Image generation with editable prompt; pluggable providers the user configures (e.g. OpenAI Images, Google Imagen, Stability AI, Replicate, fal.ai, local ComfyUI / Stable Diffusion)
- [ ] Regenerate / pick from several results; basic crop/resize per platform

## Phase 5 — Video
- [ ] Upload own videos
- [ ] Video generation with editable prompt; pluggable providers the user configures (e.g. Google Veo, Runway, Kling, Luma, Replicate, fal.ai); long-running jobs with progress
- [ ] Check format, length and size limits per platform

## Phase 6 — Scheduling and publishing
- [ ] Content calendar (drag and drop)
- [ ] Post queue per account with daily limits and spacing between posts
- [ ] Auto-publish to fanpages through Graph API
- [ ] Reminders / assisted flow for personal profiles at the scheduled time
- [ ] Post status (draft, scheduled, posted, failed) with retry and error log
- [ ] Background scheduler that runs only while the app is open (tray icon); posts missed while closed are shown as "overdue" on next start for the user to post or reschedule

## Phase 7 — Later: more platforms
- [ ] Instagram (Graph API for business accounts)
- [ ] Threads (Threads API)
- [ ] Platform abstraction so new networks plug in easily

## Cross-cutting
- [ ] Settings: LLM, image and video providers, default prompts, language
- [ ] Logs and basic analytics (posts per account per day)
- [ ] Export / backup of data
- [ ] Tests for import, scheduler and publishing logic

## Decisions
- Single user, local app: no login, no team features, no server.
- Scheduler runs only while the app is open.
- Personal profiles: semi-automatic posting only.
- LLM, image and video generation: many providers, user sets up their own (API key, model, base URL).
