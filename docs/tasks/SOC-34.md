# SOC-34: Cross-cutting: Basic analytics (posts per account per day)

- Status: Done
- Depends on: [SOC-27](SOC-27.md)
- Spec: v2 (draft)

## Implementation notes

- At most 8 series plus Others instead of 10. The chart is plain HTML instead of recharts. Numbers stay grouped after an account is deleted.

## Description

Posts > Stats tab with a range toggle (7 or 30 days, default 7), an account/tag filter (same control as the Calendar), a bar chart (recharts) of posted targets per account per day, a table of counts per account, and 'Export CSV'. Local data only, no Facebook Insights.

Data source and timestamps:
- Only post_targets is read. One target counts once, by its current status. publish_attempts is NOT used for counting (auto retries and manual retries do not add counts).
- Schema change (migration): add to post_targets `status_changed_at` (ISO UTC, set each time the status changes), plus snapshot columns `account_name`, `account_platform` (facebook, instagram, threads...) and `account_type` (page, profile...), filled when the target is created and kept when the account is deleted. post_targets.account_id stays as a plain value (no cascade delete).
- A target belongs to the local day of `status_changed_at`, only for status posted, failed or skipped. For posted this is the real posted time (Graph API publish success, or the 'I posted it' click for personal profiles), never scheduled_at. For failed it is the time of the final failure (after auto retries end); for skipped the time of the skip. If a failed target is retried and later posted, it counts only as posted, on its posted day.
- Other statuses (draft, scheduled, due, overdue) are not shown in Stats.

Range: 'last N days' = today plus the previous N-1 calendar days in the OS local timezone, from 00:00 local on the first day to now. Every day in the range appears in the chart, also days with 0 posts. The stats function takes the IANA timezone as a parameter (default: OS timezone) so tests can pin it.

Accounts:
- Label = account name + platform + type, e.g. 'Cà Phê · Facebook Page'. Grouping is by account_id, so equal names stay separate.
- Deleted accounts use the snapshot name/platform/type with the suffix ' (deleted)' and are never dropped.
- Chart: by default the top 10 accounts by posted count in the range get their own series; the rest are summed as 'Others'. The account/tag filter limits chart, table and CSV to the chosen accounts (top 10 + Others still applies to the chart).

Table: one row per account with at least one posted, failed or skipped target in the range (after the filter). Columns: Account, Platform, Type, Posted, Failed, Skipped. It uses the chosen range. No 'Others' row in the table.

CSV: same range and filter as the screen. Columns: date, account_id, account, platform, type, posted, failed, skipped. One row per (date x account) for every date in the range and every account that appears in the table, zero rows included; sorted by date, then account. Dates are YYYY-MM-DD local. UTF-8 with BOM, CRLF line ends, RFC 4180 quoting (fields with comma, quote or newline are wrapped in quotes, inner quotes doubled). Saved via a save dialog with default name stats-<from>-<to>.csv (local dates). Cancelling the dialog writes nothing.

Empty states:
- No posted, failed or skipped targets in the range (after the filter): only the message 'No posts in this period' (no chart, no table; Export CSV disabled).
- Failed or skipped targets but nothing posted: the table is shown and the chart area shows 'No posted targets in this period'.

## Acceptance criteria

### AC-1

- **Given** timezone Asia/Ho_Chi_Minh, now = 2026-12-29 10:00 local, posted targets on several days in the last 10 days, including one posted at 2026-12-28 23:30 local (2026-12-28 16:30 UTC) and one posted at 2026-12-22 12:00 local (7 days ago)
- **When** stats are computed for range 7 days
- **Then** the result has exactly 7 days 2026-12-23..2026-12-29 in order, days with no posts have count 0, the 23:30 target is counted on 2026-12-28, the 2026-12-22 target is not counted, and each per-account count equals the number of posted targets whose status_changed_at falls on that local day

### AC-2

- **Given** a target with 2 failed publish_attempts rows and a final posted status, and a target whose final status is failed after 3 attempts
- **When** stats are computed
- **Then** the first counts as 1 posted and 0 failed on the day of its success; the second counts as 1 failed and 0 posted on the day of its last failure; scheduled_at is not used

### AC-3

- **Given** a posted target whose account was deleted, and two accounts with the same name 'Cà Phê' (a Facebook Page and a Facebook personal profile)
- **When** stats are computed
- **Then** the deleted account's target is still counted, labelled with its stored name + ' (deleted)', platform and type; the two 'Cà Phê' accounts are two separate rows/series labelled 'Cà Phê · Facebook Page' and 'Cà Phê · Facebook Profile'

### AC-4

- **Given** 12 accounts with posted targets in the range
- **When** stats are computed for the chart
- **Then** the chart has 10 account series (highest posted totals in the range; ties broken by label A-Z) plus one 'Others' series whose daily value is the sum of the remaining 2 accounts; the table still lists all 12 accounts

### AC-5

- **Given** seeded data in the Stats tab
- **When** the user switches the range between 7 and 30 days and picks accounts or a tag in the filter
- **Then** the chart shows 7 or 30 day groups, the table shows Account, Platform, Type, Posted, Failed, Skipped for the chosen range, and chart and table only contain the filtered accounts

### AC-6

- **Given** the stats for a range and filter
- **When** the CSV is built
- **Then** it has header date,account_id,account,platform,type,posted,failed,skipped and one row per date in the range x account in the table, including zero rows, sorted by date then account, with YYYY-MM-DD local dates

### AC-7

- **Given** an account named 'Cà Phê, "Sài Gòn"'
- **When** 'Export CSV' is clicked and a path is chosen in the save dialog (default name stats-<from>-<to>.csv)
- **Then** the file starts with the UTF-8 BOM, uses CRLF, and the name is written as "Cà Phê, ""Sài Gòn"""; when the dialog is cancelled no file is written

### AC-8

- **Given** no posted, failed or skipped targets in the range
- **When** Stats opens
- **Then** only 'No posts in this period' is shown, with no chart and no table, and Export CSV is disabled

### AC-9

- **Given** one failed target and no posted targets in the range
- **When** Stats opens
- **Then** the table shows that account with Failed = 1, and the chart area shows 'No posted targets in this period'

## Test cases

### TC-1: Daily aggregation: local days, targets not attempts, deleted accounts, name collisions, top 10 + Others

- Covers: AC-1, AC-2, AC-3, AC-4
- Precondition: In-memory DB with migrations applied; clock fixed at 2026-12-29 10:00 Asia/Ho_Chi_Minh; timezone 'Asia/Ho_Chi_Minh' passed to the stats function (not via env var)
- Steps: Seed posted targets over the last 10 days, incl. one at 2026-12-28 23:30 local and one at 2026-12-22 12:00 local; a target with 2 failed attempts then posted; a target failed after 3 attempts; a skipped target; a posted target of a deleted account; two accounts named 'Cà Phê' (Page and Profile); 12 accounts with posts for the top-N case. Run the stats query for 7 days.
- Expected: 7 days 2026-12-23..2026-12-29 with zero days present; 23:30 target on 2026-12-28; 2026-12-22 target excluded; retried target = 1 posted, 0 failed; failed target = 1 failed on last-failure day; skipped counted; deleted account present with ' (deleted)' label; the two 'Cà Phê' accounts separate with platform/type; chart data has 10 series + 'Others' with correct sum; table has all accounts
- Command: `npx vitest run tests/unit/analytics/stats.test.ts -t TC-1`

### TC-2: Chart view: 7/30 toggle, values and filter

- Covers: AC-5
- Precondition: App started with a test DB seeded with known posted/failed/skipped targets for 3 accounts (one tagged 'Shop') over the last 30 days
- Steps: Open Posts > Stats. Count day groups, hover one known bar and read the tooltip, screenshot. Switch to 30 days, count day groups, screenshot. Filter by tag 'Shop', screenshot.
- Expected: 7 day groups, then 30; the tooltip shows the seeded count for that account/day; table rows and Posted/Failed/Skipped values match the seed for each range; after the filter only the tagged account is in chart and table; screenshots saved to CTT_EVIDENCE_DIR (or a temp folder)
- Command: `npx playwright test tests/e2e/stats.spec.ts -g TC-2`

### TC-3: CSV build and save

- Covers: AC-6, AC-7
- Precondition: Stats data for 7 days with an account named 'Cà Phê, "Sài Gòn"' and another account with no posts on some days; save dialog mocked
- Steps: Build the CSV; run export with the dialog returning a temp path; run export with the dialog cancelled
- Expected: File starts with EF BB BF; CRLF line ends; header date,account_id,account,platform,type,posted,failed,skipped; 7 x 2 rows incl. zero rows, sorted; name quoted as "Cà Phê, ""Sài Gòn"""; YYYY-MM-DD dates; default name stats-2026-12-23-2026-12-29.csv; cancel writes no file
- Command: `npx vitest run tests/unit/analytics/stats.test.ts -t TC-3`

### TC-4: Empty state and chart-only empty message

- Covers: AC-8, AC-9
- Precondition: App started with an empty test DB
- Steps: Open Posts > Stats, screenshot. Seed one failed target in the range, reload Stats, screenshot.
- Expected: First: only 'No posts in this period', no chart/table, Export CSV disabled. Second: table row with Failed = 1 and chart area shows 'No posted targets in this period'. Screenshots saved to CTT_EVIDENCE_DIR (or a temp folder)
- Command: `npx playwright test tests/e2e/stats.spec.ts -g TC-4`
