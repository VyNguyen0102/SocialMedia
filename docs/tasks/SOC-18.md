# SOC-18: Phase 3: Per-account variations of a post

- Status: Done
- Depends on: [SOC-14](SOC-14.md), [SOC-16](SOC-16.md)
- Spec: v2 (draft)

## Implementation notes

- Content is locked once any target is posted or on its way. Variations keep the language of the original.
- From SOC-38: for Instagram and Threads the prompt includes the platform's text limit.

## Description

In the post editor, each target account gets a 'Customize' tab. There the user can override the text and/or the media for that account. Accounts without an override use the base content.

Data model:
- New table post_variations(post_id, account_id, text TEXT NULL, media_ids JSON NULL, updated_at). Primary key is (post_id, account_id). It has a foreign key to posts with ON DELETE CASCADE.
- text NULL means "inherit the base text". text '' means "explicitly empty text".
- media_ids NULL means "inherit the base media". media_ids [] means "explicitly no media".
- A media override replaces the whole ordered media list. Single items are never merged.
- The link cannot be overridden. Every account always uses the base link.
- A row whose text and media_ids are both NULL is not stored.
- When an account is removed from a post's targets, its override is deleted in the same transaction.

Resolver: resolveContent(post, account) returns { text, mediaIds, link } for that account. It uses the override fields that are not NULL and the base for the rest.

Every validation and every publish path uses resolveContent:
- The SOC-14 rule (text or media required, Facebook max 63,206 chars) and the SOC-24 checkVideo blocking run on the resolved content of each target, not only on the base.
- Publishing uses it too: SOC-29 (fanpage Graph API), SOC-15 and SOC-31 (assisted posting for personal profiles; the composer gets the override text and media), and the later SOC-36/37/38 adapters.

'Reset to base' deletes the override for that account.

Persistence: overrides live in the editor state and are stored with the post on 'Save as draft' or 'Schedule'. Generation does not need the post to be saved first. If the user discards unsaved changes, the unsaved overrides are dropped too.

Locking: targets whose status is publishing or posted show their Customize tab read-only. They are skipped by generation.

'Generate variations with AI':
- Rewrites the base text once per target account (all editable targets) with the default LLM provider.
- Uses the 'Post variation' prompt template.
- If some of those targets already have a text override, a confirm dialog lists them by account name first. Confirm overwrites their text. Cancel changes nothing.
- Generation writes only the text override. Existing media overrides are kept.
- Calls run in parallel with at most 3 at a time. Each call uses the 60 s timeout from SOC-16.
- Each account shows its own loading state. The button is disabled while a run is in progress, so a double click starts nothing extra.
- Response parsing: plain text, then trim, then remove surrounding quotes and ``` code fences, then trim again.
- An empty result, or a result equal to the base text after trimming, is a failure for that account. Failures show an error and a 'Retry' button. Retry regenerates only that account.

Prompt template: 'Post variation' is added to Settings > Prompts (SOC-17). It has built-in English and Vietnamese defaults. The user can edit it and reset it to the default. Variables: {{base_text}}, {{account_name}}, {{platform}}, {{language}}.

## Workflow

Generation is async with a confirm branch, parallel per-account calls, partial failures and per-account retry.

```mermaid
flowchart TD
  A[Click Generate variations] --> B{Default LLM, base text and editable targets?}
  B -- no --> X[Button disabled with hint]
  B -- yes --> C{Any target has text override?}
  C -- yes --> D[Confirm dialog listing accounts]
  D -- Cancel --> Z[No changes]
  D -- Confirm --> E
  C -- no --> E[Run calls, max 3 parallel, per-account spinner]
  E --> F{Result non-empty and differs from base?}
  F -- yes --> G[Set text override in editor state]
  F -- no / error / timeout --> H[Show error + Retry for that account]
  H -- Retry --> E
  G --> I[Save as draft / Schedule persists post_variations]
```

## Acceptance criteria

### AC-1

- **Given** a post with targets A, B, C; B has a text override and base media; C has a media-only override [m2, m1]
- **When** resolveContent runs for A, B and C
- **Then** A gets base text and base media; B gets its override text and the base media; C gets the base text and media [m2, m1] in that order; all three get the base link

### AC-2

- **Given** the post_variations table
- **When** overrides are saved with text '' and media [] , with both fields NULL, or the account is removed from targets
- **Then** '' and [] are stored and resolve as empty (not inherited); a both-NULL override stores no row; removing the target deletes its row in the same transaction

### AC-3

- **Given** a saved post with an override for B
- **When** 'Reset to base' is clicked for B and the post is saved
- **Then** B's Customize tab shows the base content, no post_variations row exists for B, and resolveContent(post, B) returns the base content

### AC-4

- **Given** a Facebook post with valid base content and an override for B with text '' and media []
- **When** the post is validated on save or schedule
- **Then** validation fails for account B with the 'text or media required' error; an override text over 63,206 chars or an override video that fails checkVideo also blocks with an error naming the account

### AC-5

- **Given** a post with an override text and media for fanpage F and personal profile P
- **When** F is published via the Graph API publisher and the assisted flow runs for P
- **Then** the Graph API request for F contains the override text and media, and the assisted composer for P is filled with the override text and attached override media (the app still never clicks Post)

### AC-6

- **Given** a default LLM provider, base text 'Hello' and 3 editable targets without text overrides
- **When** 'Generate variations with AI' is clicked
- **Then** exactly 3 LLM calls are made, each prompt contains the base text and that account's name, and 3 text overrides are set whose trimmed text differs from the trimmed base text; surrounding quotes and code fences in responses are removed

### AC-7

- **Given** the LLM returns an empty string (after cleanup) or the base text unchanged for account B
- **When** variations are generated
- **Then** no override is set for B and B shows an error 'Variation was empty or identical to the base text' with a 'Retry' button

### AC-8

- **Given** targets A and B already have text overrides and C has none
- **When** 'Generate variations with AI' is clicked
- **Then** a confirm dialog lists A and B by name; Cancel makes no LLM calls and leaves all overrides unchanged; Confirm generates for A, B and C, overwriting A and B text and keeping any media overrides

### AC-9

- **Given** no default LLM provider configured, or empty (trimmed) base text, or no targets
- **When** the editor is shown
- **Then** the 'Generate variations with AI' button is disabled; with no default LLM the hint 'Set a default LLM provider in Settings > AI > LLM' is shown with a link that opens that page; with empty text or no targets the hint says 'Add base text and at least one target'

### AC-10

- **Given** 6 editable targets and an LLM mock that delays each response
- **When** generation runs and the button is clicked again during the run
- **Then** at most 3 calls are in flight at any time, each pending account shows a loading indicator, the button is disabled until all finish, and no extra calls are made by the second click

### AC-11

- **Given** the LLM fails (error or 60 s timeout) for 1 of 3 accounts
- **When** variations are generated and then 'Retry' is clicked for the failed account
- **Then** after generation 2 overrides are set and the failed account shows an error with 'Retry'; after Retry succeeds the failed account has its override and the 2 other overrides are unchanged

### AC-12

- **Given** a post where target A has status posted and target B has status publishing
- **When** the editor opens and generation runs
- **Then** A and B Customize tabs are read-only ('Reset to base' hidden) and no LLM call is made for A or B

### AC-13

- **Given** Settings > Prompts
- **When** the user opens the 'Post variation' template, edits it, and clicks 'Reset to default'
- **Then** built-in English and Vietnamese defaults exist, both contain {{base_text}} and {{account_name}}, the edited text is used for the next generation, and reset restores the built-in default for the chosen language

### AC-14

- **Given** a new post that has never been saved
- **When** variations are generated and the user clicks 'Save as draft' (or discards instead)
- **Then** generation works without a prior save; after save the overrides exist in post_variations; after discard no post and no post_variations rows exist

## Test cases

### TC-1: Resolver picks text and media overrides

- Covers: AC-1
- Precondition: Post fixture: A no override, B text-only override, C media-only override [m2, m1]
- Steps: Call resolveContent for A, B, C
- Expected: A: base text + base media; B: override text + base media; C: base text + [m2, m1]; all base link
- Command: `npx vitest run tests/unit/posts/variations.test.ts -t TC-1`

### TC-2: Reset to base removes stored override

- Covers: AC-3
- Precondition: Saved post with override for B
- Steps: Open editor, Customize B, click Reset to base, save, screenshot, query override via IPC
- Expected: Base content shown for B; no post_variations row for B; resolveContent returns base
- Command: `npx playwright test tests/e2e/variations.spec.ts -g TC-2`

### TC-3: Generate variations builds correct prompts

- Covers: AC-6
- Precondition: Mock LLM records prompts and returns distinct text wrapped in quotes or code fences
- Steps: Run the generate service for 3 targets
- Expected: 3 calls; each prompt contains base text and its account name; 3 cleaned overrides, each different from base
- Command: `npx vitest run tests/unit/posts/variations.test.ts -t TC-3`

### TC-4: Generate button disabled states

- Covers: AC-9
- Precondition: No default LLM provider; then LLM set with empty base text; then no targets
- Steps: Open editor in each state, screenshot, click hint link
- Expected: Button disabled in all 3 states with the specified hints; link opens Settings > AI > LLM
- Command: `npx playwright test tests/e2e/variations.spec.ts -g TC-4`

### TC-5: Partial failure and retry

- Covers: AC-11
- Precondition: Mock LLM fails on 2nd account (error), then succeeds on retry; second fixture times out at 60 s with fake timers
- Steps: Run generate service, then retry the failed account
- Expected: 2 overrides + 1 error after generation; after retry 3 overrides and the first 2 unchanged; timeout handled as failure
- Command: `npx vitest run tests/unit/posts/variations.test.ts -t TC-5`

### TC-6: Override storage semantics

- Covers: AC-2
- Precondition: Migrated test database with a post and 2 targets
- Steps: Save override with '' and []; save override with both NULL; remove a target that has an override
- Expected: '' and [] stored and resolved as empty; no row for both-NULL; row deleted when target removed
- Command: `npx vitest run tests/unit/posts/variations-repo.test.ts -t TC-6`

### TC-7: Validation runs on resolved content

- Covers: AC-4
- Precondition: Valid base; overrides: B empty text + no media, C text of 63,207 chars, D video failing checkVideo
- Steps: Validate the post
- Expected: Errors for B, C and D each naming the account; A valid
- Command: `npx vitest run tests/unit/posts/variations-validation.test.ts -t TC-7`

### TC-8: Publish paths use overrides

- Covers: AC-5
- Precondition: Mocked Graph API and assisted composer filler; post with overrides for fanpage F and profile P
- Steps: Publish F and run assisted flow for P
- Expected: Graph request has F override text/media; composer filled with P override text and media; no Post click
- Command: `npx vitest run tests/unit/posts/variations-publish.test.ts -t TC-8`

### TC-9: Empty or unchanged response is a failure

- Covers: AC-7
- Precondition: Mock LLM returns '""' for A and the base text with extra spaces for B
- Steps: Run generate service
- Expected: No overrides for A and B; both have the 'empty or identical' error with retry available
- Command: `npx vitest run tests/unit/posts/variations.test.ts -t TC-9`

### TC-10: Confirm dialog before overwriting

- Covers: AC-8
- Precondition: A and B have text overrides (B also media override), C none; mock LLM
- Steps: Click generate, screenshot dialog, Cancel; click again, Confirm
- Expected: Dialog lists A and B; Cancel makes 0 calls and no changes; Confirm overwrites A and B text, keeps B media, creates C
- Command: `npx playwright test tests/e2e/variations.spec.ts -g TC-10`

### TC-11: Concurrency, loading and double click

- Covers: AC-10
- Precondition: 6 targets; mock LLM with delayed responses that counts in-flight calls
- Steps: Click generate twice quickly, screenshot during the run
- Expected: Max 3 in flight; spinners on pending accounts; button disabled; exactly 6 calls total
- Command: `npx playwright test tests/e2e/variations.spec.ts -g TC-11`

### TC-12: Locked targets

- Covers: AC-12
- Precondition: Post with A posted, B publishing, C draft; mock LLM
- Steps: Open editor, screenshot A and B tabs, generate
- Expected: A and B read-only without Reset; only 1 LLM call (C)
- Command: `npx playwright test tests/e2e/variations.spec.ts -g TC-12`

### TC-13: Variation prompt template defaults and reset

- Covers: AC-13
- Precondition: Fresh settings
- Steps: Load EN and VI defaults, save an edited template, render it, reset
- Expected: Both defaults contain {{base_text}} and {{account_name}}; rendering uses edited text; reset restores default
- Command: `npx vitest run tests/unit/prompts/variation-template.test.ts -t TC-13`

### TC-14: Unsaved post keeps overrides until save

- Covers: AC-14
- Precondition: New post, never saved; mock LLM
- Steps: Generate variations, Save as draft, check DB; repeat on a new post and discard
- Expected: Saved post has post_variations rows; discarded post leaves no post and no rows
- Command: `npx playwright test tests/e2e/variations.spec.ts -g TC-14`
