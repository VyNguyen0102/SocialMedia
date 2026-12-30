# Task board

Exported from ClaudeTaskTracker on 2026-12-30. Statuses are a snapshot; the app does not sync with these files. SOC-2 to SOC-4, SOC-6 to SOC-11, SOC-13 to SOC-15, SOC-24 and SOC-27 to SOC-33 were updated by hand after the export.

| Task | Title | Status | Depends on | Spec |
|---|---|---|---|---|
| [SOC-1](tasks/SOC-1.md) | Phase 0: Project scaffold (Electron + React + TypeScript, Vitest, Playwright) | Done | - | v4 locked |
| [SOC-2](tasks/SOC-2.md) | Phase 0: SQLite database with migrations and settings repository | Done | SOC-1 | v5 locked |
| [SOC-3](tasks/SOC-3.md) | Phase 0: Secure secret storage (OS keychain via Electron safeStorage) | Done | SOC-2 | v3 draft |
| [SOC-4](tasks/SOC-4.md) | Phase 0: Base UI layout with sidebar, Settings sub-navigation and English/Vietnamese i18n | Done | SOC-2 | v2 draft |
| [SOC-5](tasks/SOC-5.md) | Phase 0: Packaging (.exe, .dmg) and auto-update from a public releases repo | Todo | SOC-4 | v2 draft |
| [SOC-6](tasks/SOC-6.md) | Phase 0: Logging and log viewer | Done | SOC-4 | v2 draft |
| [SOC-7](tasks/SOC-7.md) | Phase 1: Account data model, Accounts page, groups and tags | Done | SOC-3, SOC-4 | v2 draft |
| [SOC-8](tasks/SOC-8.md) | Phase 1: Connect Facebook fanpages via Facebook Login (user's own Meta App) | Done | SOC-7 | v2 draft |
| [SOC-9](tasks/SOC-9.md) | Phase 1: Personal profiles as isolated persistent browser sessions | Done | SOC-7 | v2 draft |
| [SOC-10](tasks/SOC-10.md) | Phase 1: Account health checks (token expired, logged out, checkpoint) | Done | SOC-8, SOC-9 | v2 draft |
| [SOC-11](tasks/SOC-11.md) | Phase 2: Multi-session browser with tabs and side-by-side panes | Done | SOC-9 | v1 draft |
| [SOC-12](tasks/SOC-12.md) | Phase 2: Optional per-session proxy and user agent | Todo | SOC-11 | v2 draft |
| [SOC-13](tasks/SOC-13.md) | Phase 4: Media library with image upload | Done | SOC-4 | v2 draft |
| [SOC-14](tasks/SOC-14.md) | Phase 3: Post data model and post editor | Done | SOC-7, SOC-13 | v2 draft |
| [SOC-15](tasks/SOC-15.md) | Phase 2: Assisted posting for personal profiles (user clicks Post) | Done | SOC-11, SOC-14 | v2 draft |
| [SOC-16](tasks/SOC-16.md) | Phase 3: AI provider framework and LLM providers | Todo | SOC-3, SOC-4 | v2 draft |
| [SOC-17](tasks/SOC-17.md) | Phase 3: LLM post generation with editable prompt templates | Todo | SOC-14, SOC-16 | v2 draft |
| [SOC-18](tasks/SOC-18.md) | Phase 3: Per-account variations of a post | Todo | SOC-14, SOC-16 | v2 draft |
| [SOC-19](tasks/SOC-19.md) | Phase 3: Excel import with template, validation and error report | Todo | SOC-14 | v1 draft |
| [SOC-20](tasks/SOC-20.md) | Phase 3: Ready-made chatbot prompt for building the import file, plus Paste answer | Todo | SOC-19 | v2 draft |
| [SOC-21](tasks/SOC-21.md) | Phase 4: Image generation providers | Todo | SOC-13, SOC-16 | v2 draft |
| [SOC-22](tasks/SOC-22.md) | Phase 4: Image generation UI (editable prompt, regenerate, pick) | Todo | SOC-21 | v2 draft |
| [SOC-23](tasks/SOC-23.md) | Phase 4: Crop and resize images per platform | Todo | SOC-13 | v2 draft |
| [SOC-24](tasks/SOC-24.md) | Phase 5: Video upload and per-platform format, length and size checks | Done | SOC-13, SOC-14 | v2 draft |
| [SOC-25](tasks/SOC-25.md) | Phase 5: Video generation providers and long-running job engine | Todo | SOC-13, SOC-16 | v2 draft |
| [SOC-26](tasks/SOC-26.md) | Phase 5: Video generation UI with editable prompt and progress | Todo | SOC-24, SOC-25 | v1 draft |
| [SOC-27](tasks/SOC-27.md) | Phase 6: Scheduling core (status machine, queue rules, retry, error log) | Done | SOC-6, SOC-14 | v1 draft |
| [SOC-28](tasks/SOC-28.md) | Phase 6: Scheduler runtime, tray icon and overdue handling | Done | SOC-27 | v1 draft |
| [SOC-29](tasks/SOC-29.md) | Phase 6: Auto-publish to Facebook fanpages via Graph API | Done | SOC-8, SOC-24, SOC-28 | v2 draft |
| [SOC-30](tasks/SOC-30.md) | Phase 6: Content calendar with drag and drop | Done | SOC-27 | v1 draft |
| [SOC-31](tasks/SOC-31.md) | Phase 6: Reminders and assisted flow for personal profiles at scheduled time | Done | SOC-15, SOC-28 | v1 draft |
| [SOC-32](tasks/SOC-32.md) | Phase 6: Telegram bot reminders (optional) | Done | SOC-28 | v1 draft |
| [SOC-33](tasks/SOC-33.md) | Phase 6: Posts status view with retry and error log | Done | SOC-27 | v2 draft |
| [SOC-34](tasks/SOC-34.md) | Cross-cutting: Basic analytics (posts per account per day) | Todo | SOC-27 | v2 draft |
| [SOC-35](tasks/SOC-35.md) | Cross-cutting: Export, backup and restore | Todo | SOC-3, SOC-13 | v7 draft |
| [SOC-36](tasks/SOC-36.md) | Phase 7: Platform abstraction for social networks | Todo | SOC-10, SOC-29 | v7 draft |
| [SOC-37](tasks/SOC-37.md) | Phase 7: Instagram business accounts (Graph API) | Todo | SOC-36 | v1 draft |
| [SOC-38](tasks/SOC-38.md) | Phase 7: Threads (Threads API) | Todo | SOC-36 | v1 draft |
