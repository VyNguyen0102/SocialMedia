# SOC-7: Phase 1: Account data model, Accounts page, groups and tags

- Status: Implemented on 2026-12-30, on `main` since commit 7bd21b4
- Depends on: [SOC-3](SOC-3.md), [SOC-4](SOC-4.md)
- Spec: v2 (draft)

## Implementation notes

These replace the matching parts of the spec below.

- **Search.** Filtering runs in the renderer (`src/shared/accounts/search.ts`), so there is no `name_search` column.
- **Secrets.** They live in the same database (SOC-3), so they are deleted in the delete transaction. `pending_cleanup` only holds session folders.
- **Session folders.** The `pending_cleanup` row stays until the next start, also after a successful removal. On quit, Chromium can create the folder again with an empty cache index, so the next start removes it once more. This changes AC "no pending_cleanup rows remain".
- **Hooks.** SOC-11 and SOC-14 use `deletion.addHook({ check, beforeDelete, onDelete })`. No feature blocks a deletion yet; the blocked dialog is tested with a replaced answer.

## Description

Data model, Accounts page, tags and account deletion. This task owns the deleteAccount service and the partition cleanup code. SOC-9 calls it and does not duplicate it.

SCHEMA (migration)
- accounts: id, platform (facebook|instagram|threads), type (fanpage|personal|business|profile), auth_mode (api|browser), external_id (TEXT NULL), name, name_search (normalized name, see Search), avatar_path (NULL), status (ok|token_expired|logged_out|checkpoint|unknown), last_checked_at (NULL), last_check_error (TEXT NULL; SOC-10 writes its 'last check failed' note here), partition (NULL for api accounts), settings JSON, created_at, updated_at.
- Publishing dispatch (SOC-28) uses auth_mode, not type. api = Graph/Threads/IG API. browser = assisted/reminder flow. Facebook fanpage, Instagram business and Threads 'profile' accounts use auth_mode=api. Facebook personal profiles use auth_mode=browser.
- Initial status: 'unknown' for api accounts until their first check. 'logged_out' for browser accounts until login.
- external_id is nullable. Personal profiles fill it after login from the c_user cookie (SOC-9). A partial unique index on (platform, external_id) applies WHERE external_id IS NOT NULL. upsertAccount(platform, external_id, ...) updates the existing row (name, avatar, type, status) and keeps its id, tags and settings. Re-adding a connected page (SOC-8) therefore never creates a duplicate. If a personal profile logs in as a c_user that another account already uses, SOC-9 shows an error and does not save it.
- tags: id, name, name_key (Unicode lowercase of the trimmed name, UNIQUE), color, created_at.
- account_tags: account_id, tag_id, PK(account_id, tag_id). Both FKs use ON DELETE CASCADE.
- pending_cleanup: id, kind (partition_dir|secret), target, attempts, last_error, created_at.

SEARCH
- name_search = name after NFD normalization, combining marks removed, đ/Đ mapped to d, lowercased, and all whitespace removed. The query is normalized the same way and matched as a substring. LIKE wildcards (% and _) are escaped. So 'cafe' matches 'Cà Phê Sữa', and 'SHOP' matches 'My Shop'.

TAGS
- The name is trimmed and must have 1 to 30 characters. It must be unique case-insensitively (by name_key). Creating a tag or renaming one to an existing name fails with the inline error 'A tag with this name already exists'. An empty name shows 'Tag name is required'. A name that is too long shows 'Max 30 characters'.
- Colors come from a fixed palette of 8: #64748B (default), #EF4444, #F97316, #EAB308, #22C55E, #06B6D4, #3B82F6, #A855F7. No other values are accepted.
- Tag manager (dialog opened from the Accounts page): list, create, rename, change color, delete. Deleting a tag asks for confirmation and shows how many accounts use it.
- Assignment: each row has a 'Tags' picker button. It opens a checklist of all tags, and checking or unchecking one adds or removes the link right away. Each assigned tag shows as a colored chip on the row. The chip has an 'x' that removes that tag from that account.
- Filter: a multi-select tag filter in the toolbar. Several selected tags combine with OR (the account has at least one of them). Search and the tag filter combine with AND.

ACCOUNTS PAGE
- Row: avatar, or a fallback circle with up to 2 initials of the name when avatar_path is null or the file is missing; name; platform icon; type label; status badge; tag chips; Tags button; Delete button.
- Status badges (label / color): ok 'Connected' green; token_expired 'Token expired' orange; logged_out 'Logged out' gray; checkpoint 'Checkpoint' red; unknown 'Not checked' slate. Each badge has data-status=<status>.
- Empty state (no accounts at all): message plus the 'Add fanpage' and 'Add personal profile' buttons.
- No-results state (accounts exist but search or filter match none): 'No accounts match your filters' and a 'Clear filters' button that resets search and tags. The add buttons from the empty state are not shown here.

DELETE ACCOUNT (deleteAccount service, main process)
1. Guard: the service calls the registered AccountDeleteHooks.check(accountId). SOC-14 registers a hook that counts the account's post_targets in status scheduled, overdue or publishing. If any count is > 0, deletion is blocked. The dialog then says 'This account has N scheduled posts. Unschedule or move them first.' and has no Delete button.
2. Confirmation dialog with Cancel and Delete. Cancel changes nothing.
3. Close all open browser tabs of the account. This goes through the BrowserTabs.closeForAccount hook, which is a no-op until SOC-11 registers it.
4. One DB transaction: AccountDeleteHooks.onDelete(accountId, accountName, tx) runs first. SOC-14 deletes draft targets there, and posted/failed targets, attempts and stats keep an account_name snapshot with account_id set to NULL. Then the account row is deleted; account_tags cascade. A pending_cleanup row is inserted for each secret key and for the partition folder.
5. After commit: delete the keychain secrets (page token for fanpages, any per-account keys). For browser accounts only, clear the partition storage (session.clearStorageData) and remove the partition folder. Each step that succeeds removes its pending_cleanup row. A step that fails is logged with the error and its row stays with attempts+1.
6. On app start, every pending_cleanup row is retried and removed on success.
- api accounts never call the session/partition code.

Out of scope: the Facebook connect flow (SOC-8), personal login (SOC-9), health checks (SOC-10), browser tabs (SOC-11), post tables (SOC-14). This task defines the hook interfaces they plug into.

## Workflow

Account deletion has a business guard branch, a DB transaction, external cleanup steps that can fail, and a retry on next start.

```mermaid
flowchart TD
  A[User clicks Delete] --> B{Hooks.check: scheduled/overdue/publishing targets?}
  B -- yes --> C[Dialog: blocked, N scheduled posts, no Delete button]
  B -- no --> D[Confirm dialog]
  D -- Cancel --> E[Nothing changes]
  D -- Delete --> F[Close account's open tabs]
  F --> G[Transaction: onDelete hooks - drafts deleted, history keeps name; delete account row + tag links; insert pending_cleanup rows]
  G --> H[Delete keychain secrets]
  H --> I{auth_mode = browser?}
  I -- no --> K[Done]
  I -- yes --> J[Clear partition storage + remove folder]
  J -- ok --> K
  J -- fail --> L[Log error, keep pending_cleanup row]
  H -- fail --> L
  L --> M[Next app start: retry pending_cleanup]
  M -- ok --> N[Remove pending_cleanup row]
  M -- fail --> L
```

## Acceptance criteria

### AC-1

- **Given** no accounts in the database
- **When** the Accounts page opens
- **Then** the empty state shows the 'Add fanpage' and 'Add personal profile' buttons, and no list or no-results message is shown

### AC-2

- **Given** accounts exist, including one per status and one personal account with avatar_path null
- **When** the page opens
- **Then** each row shows an avatar image or, when there is no avatar, a circle with up to 2 initials; the name, platform icon, type label and a status badge with data-status equal to the status; labels are ok='Connected' (green), token_expired='Token expired' (orange), logged_out='Logged out' (gray), checkpoint='Checkpoint' (red), unknown='Not checked' (slate)

### AC-3

- **Given** tags 'Client A' and 'Food' and accounts X, Y, Z
- **When** the user uses the row Tags picker to give X both tags and Y only 'Client A', then selects only 'Food' in the filter
- **Then** only X is listed and its row shows both tag chips; when 'Client A' is also selected (OR), X and Y are listed; removing a chip with its 'x' unlinks that tag from that account only

### AC-4

- **Given** a tag linked to 2 accounts
- **When** the tag is deleted
- **Then** the tag and its 2 account_tags rows are removed and both accounts still exist

### AC-5

- **Given** a personal account (auth_mode=browser) with 1 secret, 1 tag link, a partition and no blocking post targets
- **When** the user confirms delete
- **Then** open tabs of that account are closed first; then the account row, its tag links and its secret are removed, the partition storage is cleared and the folder removed, and no pending_cleanup rows remain

### AC-6

- **Given** 10 accounts including 'My Shop', 'SHOPPING Mall', 'Food Corner', 'Cà Phê Sữa' and 'Đồ Ăn Ngon'
- **When** the user types a search query
- **Then** matching ignores case, diacritics and whitespace: 'shop' lists exactly 'My Shop' and 'SHOPPING Mall', 'cafe' lists exactly 'Cà Phê Sữa', 'DO AN' lists exactly 'Đồ Ăn Ngon', and '%' lists none (wildcards are escaped)

### AC-7

- **Given** accounts exist
- **When** search and/or the tag filter match no account
- **Then** 'No accounts match your filters' and a 'Clear filters' button are shown without the empty-state add buttons; clicking 'Clear filters' resets search and tags and lists all accounts again; search and the tag filter combine with AND

### AC-8

- **Given** a tag named 'Food' exists
- **When** the user creates or renames a tag to ' food ', to '' or to a name of 31 characters
- **Then** the save is rejected with 'A tag with this name already exists', 'Tag name is required' or 'Max 30 characters' respectively, and no tag changes; a valid name is stored trimmed

### AC-9

- **Given** a tag 'Client A' with the default color #64748B assigned to an account
- **When** the user renames it to 'Client B' and picks #22C55E from the palette
- **Then** the tag manager and the account's chip show 'Client B' in #22C55E; the repository rejects any color not in the 8-color palette

### AC-10

- **Given** an account with a tag and a secret
- **When** the user opens the delete dialog and clicks Cancel
- **Then** the dialog closes, the row is still listed with its tag chip, and the secret is still in the keychain

### AC-11

- **Given** a fanpage (auth_mode=api) with a page token secret
- **When** the delete is confirmed
- **Then** the row, its tag links and the page token are removed, and the session/partition cleaner is never called

### AC-12

- **Given** an account with registered delete hooks reporting 2 scheduled targets
- **When** the user clicks Delete
- **Then** the dialog shows 'This account has 2 scheduled posts. Unschedule or move them first.' with no Delete button and nothing is removed; with 0 blocking targets, the onDelete hook receives the account id and name inside the same transaction as the row delete, and if the hook throws, the transaction rolls back and the account remains

### AC-13

- **Given** a personal account whose partition folder cannot be removed (locked)
- **When** the delete is confirmed
- **Then** the account row and secrets are still removed, an error log entry names the folder, and a pending_cleanup row with attempts=1 remains; on the next start the folder removal is retried and on success the pending_cleanup row is deleted

### AC-14

- **Given** an empty database
- **When** a fanpage and a personal profile are created without external_id for the profile
- **Then** the fanpage has status 'unknown' and auth_mode 'api'; the profile has status 'logged_out', auth_mode 'browser', external_id NULL; a Threads account of type 'profile' has auth_mode 'api'; last_check_error exists and is NULL

### AC-15

- **Given** a facebook fanpage with external_id '123' tagged 'Food'
- **When** upsertAccount is called again with platform facebook and external_id '123' and a new name
- **Then** there is still exactly one row with the same id, the new name and the 'Food' tag; inserting a second row with the same (platform, external_id) directly fails; two personal profiles with NULL external_id can coexist

## Test cases

### TC-1: Empty state

- Covers: AC-1
- Precondition: Empty userData
- Steps: Launch app, open Accounts, screenshot
- Expected: 'Add fanpage' and 'Add personal profile' visible; no-results message absent
- Command: `npx playwright test tests/e2e/accounts.spec.ts -g TC-1`

### TC-2: Rows, avatar fallback and status badges

- Covers: AC-2
- Precondition: Seed 5 accounts, one per status (ok, token_expired, logged_out, checkpoint, unknown), fanpages and personal, one personal named 'Lan Anh' with avatar_path null
- Steps: Open Accounts, screenshot, inspect each row
- Expected: Each row has avatar or initials 'LA' for Lan Anh, name, platform icon, type label; each badge has the correct data-status, label and color class
- Command: `npx playwright test tests/e2e/accounts.spec.ts -g TC-2`

### TC-3: Tag assign via picker, chip removal and OR filter

- Covers: AC-3
- Precondition: Seed accounts X, Y, Z without tags
- Steps: Create tags 'Client A' and 'Food' in the tag manager; via row Tags picker give X both, Y only 'Client A'; filter 'Food'; screenshot; add 'Client A' to filter; then remove 'Food' chip from X
- Expected: 'Food' filter lists only X with 2 chips; both tags list X and Y (not Z); after removing the chip X has only 'Client A' and Y is unchanged
- Command: `npx playwright test tests/e2e/accounts.spec.ts -g TC-3`

### TC-4: Delete tag keeps accounts

- Covers: AC-4
- Precondition: In-memory DB, tag linked to 2 accounts
- Steps: Call tagsRepo.delete(tagId)
- Expected: Tag row and 2 account_tags rows gone; both accounts present
- Command: `npx vitest run tests/unit/accounts/tags-repo.test.ts -t TC-4`

### TC-5: Delete personal account cascades

- Covers: AC-5
- Precondition: In-memory DB, fake secret store, fake session cleaner and fake BrowserTabs; personal account with 1 secret, 1 tag link, partition
- Steps: Call deleteAccount(id)
- Expected: closeForAccount called before the DB delete; row, tag link and secret removed; clearStorageData and folder removal called once with the partition; pending_cleanup empty
- Command: `npx vitest run tests/unit/accounts/accounts-service.test.ts -t TC-5`

### TC-6: Search is case-, accent- and whitespace-insensitive

- Covers: AC-6
- Precondition: Seed 10 accounts: 'My Shop', 'SHOPPING Mall', 'Food Corner', 'Cà Phê Sữa', 'Đồ Ăn Ngon' and 5 unrelated names
- Steps: Type 'shop', then 'cafe', then 'DO AN', then '%'; screenshot after each
- Expected: Exactly 2, 1, 1 and 0 rows with the names listed in AC-6
- Command: `npx playwright test tests/e2e/accounts.spec.ts -g TC-6`

### TC-7: No-results state and Clear filters

- Covers: AC-7
- Precondition: Seed 'My Shop' tagged 'Food' and 'Food Corner' tagged 'Client A'
- Steps: Select filter 'Food' and type 'corner'; screenshot; click 'Clear filters'
- Expected: No-results message and 'Clear filters' shown, add buttons absent (AND combination); after clearing, both accounts listed and inputs empty
- Command: `npx playwright test tests/e2e/accounts.spec.ts -g TC-7`

### TC-8: Tag name validation on create and rename

- Covers: AC-8
- Precondition: In-memory DB with tag 'Food' and tag 'Drinks'
- Steps: create(' food '), create(''), create(31 chars), rename Drinks to 'FOOD', create('  Travel  ')
- Expected: First four reject with the exact error messages and leave tags unchanged; last stores 'Travel'
- Command: `npx vitest run tests/unit/accounts/tags-repo.test.ts -t TC-8`

### TC-9: Rename tag and change color

- Covers: AC-9
- Precondition: Seed tag 'Client A' (default color) assigned to one account
- Steps: Open tag manager, rename to 'Client B', pick green #22C55E, save; screenshot list
- Expected: Tag manager and row chip show 'Client B' with background #22C55E
- Command: `npx playwright test tests/e2e/accounts.spec.ts -g TC-9`

### TC-10: Default color and palette enforcement

- Covers: AC-9
- Precondition: In-memory DB
- Steps: create('X') without color; setColor to '#123456'
- Expected: New tag color is #64748B; '#123456' is rejected and the color is unchanged
- Command: `npx vitest run tests/unit/accounts/tags-repo.test.ts -t TC-10`

### TC-11: Cancel delete dialog changes nothing

- Covers: AC-10
- Precondition: Seed account with tag 'Food' and a test secret
- Steps: Click Delete on the row, screenshot dialog, click Cancel; query secret via test IPC
- Expected: Row and 'Food' chip still listed; secret still present
- Command: `npx playwright test tests/e2e/accounts.spec.ts -g TC-11`

### TC-12: Delete fanpage removes token, no session code

- Covers: AC-11
- Precondition: In-memory DB, fake secret store with page token, spy session cleaner
- Steps: Call deleteAccount(fanpageId)
- Expected: Row, tag links and page token removed; session cleaner spy called 0 times
- Command: `npx vitest run tests/unit/accounts/accounts-service.test.ts -t TC-12`

### TC-13: Delete blocked by scheduled targets

- Covers: AC-12
- Precondition: Seed account; register a fake delete hook whose check returns 2 blocking targets
- Steps: Click Delete on the row; screenshot
- Expected: Dialog shows 'This account has 2 scheduled posts. Unschedule or move them first.' and no Delete button; account still listed
- Command: `npx playwright test tests/e2e/accounts.spec.ts -g TC-13`

### TC-14: onDelete hook runs in transaction and rollback on error

- Covers: AC-12
- Precondition: In-memory DB; fake hook with check returning 0
- Steps: deleteAccount with a hook that records (id, name, tx); then with a hook that throws
- Expected: First: hook received id and name, row deleted; second: deleteAccount rejects, account row, tag links and secrets remain, no pending_cleanup rows
- Command: `npx vitest run tests/unit/accounts/accounts-service.test.ts -t TC-14`

### TC-15: Locked partition folder is retried on next start

- Covers: AC-13
- Precondition: In-memory DB; fake fs whose folder removal throws EBUSY once, then succeeds
- Steps: deleteAccount(personalId); then run startup cleanup
- Expected: After delete: row and secret gone, error logged with folder path, pending_cleanup row attempts=1; after startup cleanup: folder removed, pending_cleanup empty
- Command: `npx vitest run tests/unit/accounts/accounts-service.test.ts -t TC-15`

### TC-16: Defaults for new accounts

- Covers: AC-14
- Precondition: In-memory DB after migrations
- Steps: Create fanpage, personal profile (no external_id) and Threads profile via accountsRepo
- Expected: Fanpage unknown/api; personal logged_out/browser/external_id NULL; Threads profile auth_mode api; last_check_error NULL for all
- Command: `npx vitest run tests/unit/accounts/accounts-repo.test.ts -t TC-16`

### TC-17: Upsert by (platform, external_id), no duplicates

- Covers: AC-15
- Precondition: In-memory DB with facebook fanpage external_id '123' tagged 'Food'
- Steps: upsertAccount same key with new name; raw insert duplicate; insert two personal with NULL external_id
- Expected: One row, same id, new name, tag kept; raw duplicate throws a UNIQUE error; both NULL-id personals inserted
- Command: `npx vitest run tests/unit/accounts/accounts-repo.test.ts -t TC-17`

### TC-18: Search normalization function

- Covers: AC-6
- Precondition: None
- Steps: Call normalizeForSearch on 'Cà Phê Sữa', 'Đồ Ăn Ngon', 'My Shop', and search with '50%_off' against names '50%_off sale' and '50x off'
- Expected: 'caphesua', 'doanngon', 'myshop'; the wildcard query matches only '50%_off sale'
- Command: `npx vitest run tests/unit/accounts/accounts-repo.test.ts -t TC-18`
