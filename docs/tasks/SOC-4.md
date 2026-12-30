# SOC-4: Phase 0: Base UI layout with sidebar, Settings sub-navigation and English/Vietnamese i18n

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-2](SOC-2.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Language lookup.** There is no separate `resolveLanguage`. The default of `ui.language` comes from the OS locale (SOC-2), and the renderer reads it before the first render.
- **Main-process texts.** `src/main/i18n.ts` exists and is tested, but nothing uses it yet. The first task that shows a notification or a menu wires it in.
- **Tests.** TC-5, TC-7, TC-8 and TC-9 are unit tests in `tests/unit/i18n/language.test.ts`.

## Description

App shell for the renderer plus a shared i18n layer for renderer and main process.

Layout and routing
- Left sidebar with a main navigation list (nav[aria-label="Main"]) containing exactly five items in this order: Accounts, Posts, Calendar, Media, Settings. Other sidebar widgets added later (e.g. the SOC-26 Jobs badge/panel) live outside this list.
- Router: HashRouter (routes #/accounts, #/posts, #/calendar, #/media, #/settings/:sectionId). BrowserRouter is not allowed because the packaged app loads from file://.
- Each page shows a placeholder header (h1) with its translated title. The active item has aria-current="page".
- Last visited top-level section is stored through the SOC-2 settings repository under key "ui.lastSection" (one of accounts|posts|calendar|media|settings), written on every navigation. On start: no value -> Accounts; unknown/invalid value (e.g. a route renamed later) -> Accounts, no error shown, value overwritten on next navigation.

Settings sub-navigation
- Settings page has a secondary nav (nav[aria-label="Settings"]) built from a settings section registry: registerSettingsSection({ id, labelKey, order, component }). Sections are sorted by order; route #/settings/:sectionId; unknown or missing sectionId -> General.
- This task registers only "General" (order 0, contains the language switch). Later tasks register their own sections the same way without editing the Settings page: About (SOC-5), Logs (SOC-6), Facebook (SOC-8), AI providers (SOC-16/21/25), Prompts (SOC-17), Notifications (SOC-32), Backup (SOC-35).

i18n
- react-i18next in the renderer, catalogs src/shared/i18n/en.json and vi.json shared with the main process. One init function createI18n({ lng, resources }) is used by the app and by tests; config: fallbackLng "en", returnEmptyString false, returnNull false.
- Settings key "ui.language" with values "en" | "vi". Settings > General shows a switch English / Tiếng Việt; changing it saves the key and applies immediately, no restart.
- Language resolution (main process, pure function resolveLanguage(saved, systemLocales, chromiumLocale)): 1) valid saved "ui.language" always wins over the OS locale; 2) else app.getPreferredSystemLanguages()[0]; 3) if that list is empty, app.getLocale() (note: this is the Chromium UI locale and can be "en" on a Vietnamese macOS, so it is only a fallback); 4) else "en". A locale starting with "vi" (case-insensitive, e.g. vi, vi-VN, vi_VN) -> "vi", anything else -> "en". Invalid saved values are ignored.
- For e2e tests only, when app.isPackaged is false, the command-line switch --force-system-locale=<tag> replaces the result of app.getPreferredSystemLanguages().
- No flash of English: the main process resolves the language before creating the window and passes it to the renderer (preload exposes it synchronously); the renderer awaits i18n init with that language before the first React render. The renderer sets <html lang> and data-initial-lang on <html> to the language used for the first render.
- Main process i18n service (getLanguage(), t(key, vars), onLanguageChanged(cb)) uses the same catalogs and setting. It is updated when the user changes the language and emits onLanguageChanged so the tray menu (SOC-28) can rebuild its labels, and so OS notifications (SOC-31), native dialogs and the chatbot prompt language (SOC-20) use the current language.

Testing
- E2E tests (TC-1, TC-2, TC-3, TC-6) launch the production build output (out/main entry, renderer loaded from file://), not the dev server, each with its own temporary userData folder. They save PNG screenshots into CTT_EVIDENCE_DIR, or a temp folder when it is not set.

## Acceptance criteria

### AC-1

- **Given** the production build is running from file:// with a fresh userData folder
- **When** the app starts and then each main navigation item is clicked
- **Then** Accounts is active on first launch; nav[aria-label="Main"] contains exactly 5 items in the order Accounts, Posts, Calendar, Media, Settings; after each click the URL hash is the matching route (#/accounts, #/posts, #/calendar, #/media, #/settings/general), the h1 shows the matching translated title and only the clicked item has aria-current="page"

### AC-2

- **Given** the user navigated to Calendar
- **When** the app is fully quit with app.quit() and relaunched with the same userData
- **Then** settings key ui.lastSection equals "calendar" and Calendar is the active page with its h1 shown

### AC-3

- **Given** ui.lastSection is missing, or holds an unknown value such as "old-route" or an empty string
- **When** the start route is resolved
- **Then** Accounts is opened, no error is shown or logged at error level, and the next navigation overwrites ui.lastSection with a valid value

### AC-4

- **Given** the language is English
- **When** the user picks Tiếng Việt in Settings > General
- **Then** without restart, the 5 sidebar labels, the current page h1, the Settings sub-nav labels and all labels on the General page show the vi catalog text; ui.language is saved as "vi"; after full quit and relaunch <html> has lang="vi" and data-initial-lang="vi" and the same texts are Vietnamese

### AC-5

- **Given** the en.json and vi.json catalogs
- **When** they are compared after removing i18next plural suffixes (_zero, _one, _two, _few, _many, _other) from key names
- **Then** every base key in en exists in vi and vice versa; every vi value is a non-empty string; the set of {{placeholder}} names in each vi value equals the set in the en value of the same key (for plural keys, compared against en _other)

### AC-6

- **Given** the app's createI18n function is initialized with lng "vi" and a test vi catalog that lacks one key and has another key set to ""
- **When** both keys are translated
- **Then** both return the English text from en (fallbackLng "en", returnEmptyString false)

### AC-7

- **Given** no ui.language is saved
- **When** the language is resolved
- **Then** the first entry of app.getPreferredSystemLanguages() decides it (vi* -> vi, else en); app.getLocale() is used only when that list is empty; with nothing usable the result is en; in the running app with --force-system-locale=vi-VN the UI starts in Vietnamese

### AC-8

- **Given** ui.language is saved as "en" or "vi"
- **When** the language is resolved with any OS locale
- **Then** the saved value is used; a saved value other than "en" or "vi" is ignored and the OS locale rule of AC-7 applies

### AC-9

- **Given** the main process i18n service is initialized from the same catalogs and the saved setting
- **When** the user changes the language in Settings
- **Then** the main service getLanguage() returns the new value, t() returns text from the new catalog, and every onLanguageChanged subscriber is called exactly once with the new language

### AC-10

- **Given** the Settings page
- **When** sections are registered via registerSettingsSection and #/settings/<id> is opened
- **Then** nav[aria-label="Settings"] lists registered sections sorted by order with translated labels; this task registers only General; an unknown or missing section id shows General; registering a new section requires no change to the Settings page component

## Test cases

### TC-1: Sidebar navigation on the built app

- Covers: AC-1, AC-10
- Precondition: Production build launched from file:// with a fresh temp userData
- Steps: Assert Accounts active on start. Read items of nav[aria-label="Main"]. Click each item in order; after each click check URL hash, h1 text and aria-current, and save a screenshot. On Settings, check nav[aria-label="Settings"] shows only General and it is active.
- Expected: Exactly 5 items in order Accounts, Posts, Calendar, Media, Settings; correct hash route, h1 and single active item each time; Settings sub-nav shows General
- Command: `npx playwright test tests/e2e/shell.spec.ts -g TC-1`

### TC-2: Last section restored after full quit

- Covers: AC-2
- Precondition: Production build launched with a fresh temp userData
- Steps: Click Calendar. Call app.quit() through electronApp.evaluate and wait for the process to exit. Relaunch with the same userData. Screenshot.
- Expected: Process exited; after relaunch Calendar has aria-current="page", h1 is the Calendar title, URL hash is #/calendar
- Command: `npx playwright test tests/e2e/shell.spec.ts -g TC-2`

### TC-3: Switch language to Vietnamese, live and after restart

- Covers: AC-4
- Precondition: Production build launched with fresh userData and --force-system-locale=en-US (English UI)
- Steps: Open Settings > General, choose Tiếng Việt. Screenshot. Check sidebar labels, h1, Settings sub-nav and General page labels against vi.json. Fully quit with app.quit(), relaunch with same userData, read <html> attributes, screenshot.
- Expected: All checked texts equal vi.json values before restart; after relaunch lang="vi", data-initial-lang="vi" and texts still Vietnamese
- Command: `npx playwright test tests/e2e/shell.spec.ts -g TC-3`

### TC-4: Catalog completeness, plurals, empty values and placeholders

- Covers: AC-5
- Precondition: en.json and vi.json in src/shared/i18n
- Steps: Normalize plural suffixes and compare base key sets both ways; check vi values are non-empty; compare {{placeholder}} sets per key. Also run the checker on bad fixtures: missing key, empty value, wrong placeholder, en _one/_other vs vi _other only.
- Expected: Real catalogs pass; each bad fixture is reported with its key; the plural-only-_other fixture passes
- Command: `npx vitest run tests/unit/i18n/catalogs.test.ts -t TC-4`

### TC-5: Language resolution rules

- Covers: AC-7, AC-8
- Precondition: Pure resolveLanguage(saved, systemLocales, chromiumLocale)
- Steps: Cases: (none, [vi-VN], en) -> vi; (none, [en-US], vi) -> en; (none, [fr-FR], en) -> en; (none, [VI_vn], en) -> vi; (none, [], vi) -> vi; (none, [], '') -> en; (en, [vi-VN], vi) -> en; (vi, [en-US], en) -> vi; ('de', [vi-VN], en) -> vi
- Expected: All results as listed
- Command: `npx vitest run tests/unit/i18n/locale.test.ts -t TC-5`

### TC-6: OS locale drives the first launch; saved language overrides it

- Covers: AC-7, AC-8
- Precondition: Production build, fresh temp userData
- Steps: Launch with --force-system-locale=vi-VN, screenshot, check sidebar labels and data-initial-lang. Quit. Write ui.language="en" in the same userData via the settings repository, relaunch with --force-system-locale=vi-VN, screenshot.
- Expected: First launch: Vietnamese labels, data-initial-lang="vi". Second launch: English labels, data-initial-lang="en"
- Command: `npx playwright test tests/e2e/shell.spec.ts -g TC-6`

### TC-7: Start route when last section is missing or invalid

- Covers: AC-3
- Precondition: In-memory settings repository
- Steps: Resolve start route with ui.lastSection missing, "old-route", "" and "calendar". Then record a navigation to Posts.
- Expected: accounts, accounts, accounts, calendar; no error-level log; ui.lastSection becomes "posts"
- Command: `npx vitest run tests/unit/shell/last-section.test.ts -t TC-7`

### TC-8: Fallback to English through the real init function

- Covers: AC-6
- Precondition: App createI18n function; test vi catalog missing key A and with key B = ""
- Steps: createI18n({ lng: 'vi', resources: { en: real en, vi: test vi } }); translate A and B; translate a key present in vi
- Expected: A and B return the en text; the present key returns the vi text
- Command: `npx vitest run tests/unit/i18n/init.test.ts -t TC-8`

### TC-9: Main process i18n follows language changes

- Covers: AC-9
- Precondition: Main i18n service with in-memory settings, ui.language="en", two onLanguageChanged subscribers
- Steps: Call t on a sidebar key. Apply a language change to "vi" through the same handler the Settings IPC uses. Call getLanguage and t again.
- Expected: First t returns en text; then getLanguage() is "vi", t returns vi text, each subscriber called exactly once with "vi", ui.language saved as "vi"
- Command: `npx vitest run tests/unit/i18n/main-i18n.test.ts -t TC-9`

### TC-10: Settings section registry

- Covers: AC-10
- Precondition: Settings page rendered in a test renderer with General registered plus two test sections (order 20 and 10)
- Steps: Read the Settings sub-nav order; open #/settings/test-a; open #/settings/unknown and #/settings
- Expected: Order: General, order-10 section, order-20 section with translated labels; test-a renders its component; unknown and missing ids render General
- Command: `npx vitest run tests/unit/settings/sections.test.ts -t TC-10`
