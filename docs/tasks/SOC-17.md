# SOC-17: Phase 3: LLM post generation with editable prompt templates

- Status: Done
- Depends on: [SOC-14](SOC-14.md), [SOC-16](SOC-16.md)
- Spec: v2 (draft)

## Implementation notes

- The time limit is the provider's setting (120 s by default). JSON mode is not used.

## Description

Settings > Prompts manages post templates. Allowed variables: {{topic}}, {{tone}}, {{language}}, {{count}}. Whitespace inside the braces is allowed ({{ topic }}). {{account_name}} is not supported because SOC-18 handles per-account text. Values are substituted in one pass, so a value that contains '{{' is inserted as literal text and never expanded again. Saving a template with any other variable is blocked with 'Unknown variable: <name>'.

Template model: there are two built-in templates, 'Default (English)' and 'Default (Vietnamese)'. They can be edited and reset to their built-in text, but not deleted. The user can also add, edit and delete custom templates (name 1-80 chars, must be unique; body 1-10,000 chars). All templates are stored in SQLite.

Generate dialog ('Generate with AI' on the Posts page):
- Topic: required, 1-500 chars.
- Template: preselected to the built-in that matches the UI language (Vietnamese UI → Default (Vietnamese), otherwise Default (English)).
- Tone: free text, 0-50 chars, default 'friendly'. Suggestions: friendly, professional, funny, inspirational, promotional.
- Language: free text, 1-30 chars, default 'English' or 'Vietnamese' to match the UI language.
- Count: integer 1-20, default 5.
- Target accounts: optional, multi-select.

Request: one chat request goes to the default LLM provider (SOC-16) with max output tokens 8192 and the SOC-16 timeout of 60 s. The rendered template is the user message. A fixed system message asks for only a JSON array of objects {"text": string, "link"?: string}.

Response parsing:
1. Strip ``` / ```json fences.
2. Extract the first balanced top-level JSON array from the text, ignoring any prose around it, and parse it.
3. Item handling:
   - A plain string item is accepted as {text}.
   - An item is invalid and dropped if, after trimming, its text is empty or longer than 63,206 chars (SOC-14), or if its link is present but is not an http(s) URL.
4. Result:
   - The response is invalid if there is no array, the JSON does not parse, the array is empty, or 0 valid items remain. A response cut off by the token limit usually fails these checks.
   - If 1..count valid items remain, extras beyond count are dropped. If fewer than count remain, the dialog shows 'Got N of COUNT'.

Retry: an invalid response gets exactly one retry. The retry resends the original messages plus the assistant's raw reply plus the correction message 'Your previous reply was not a valid JSON array. Reply with only a JSON array of COUNT objects, each with a "text" field.' If the second response is also invalid, no drafts are created. An error dialog shows the raw second response: the first 2,000 chars in a read-only box, plus a 'Copy full response' button. The raw text is logged at warn level, truncated to 2,000 chars, after SOC-6 redaction.

Transport errors fail at once, with no retry and no drafts:
- network error → 'Network error: <detail>'
- timeout → 'Request timed out after 60 s'
- HTTP 401/403 → 'Authentication failed. Check the API key in Settings > AI'
- HTTP 429 → 'Rate limited by the provider. Try again later'
- HTTP 5xx → 'Provider error (HTTP <code>)'

Persistence: every accepted item becomes a post with status draft and source llm, with text and the optional link. If target accounts are selected, each draft gets one post_targets row with status draft per selected account (SOC-14). All posts and post_targets rows are written in one DB transaction (all or nothing).

While a request is running (up to 2×60 s), the Generate button and the dialog inputs are disabled and a 'Generating…' progress indicator is shown. The main process also rejects a second concurrent generation, so a double-click sends only one request.

'Generate with AI' is enabled only when a default LLM provider exists. Otherwise it is disabled and shows the hint 'Set up an LLM provider', which links to Settings > AI > LLM. The button state updates without an app restart when a default provider is added or removed.

## Workflow

Async LLM request with a content retry branch, immediate-fail branch for transport errors, and an all-or-nothing DB write.

```mermaid
flowchart TD
  A[User clicks Generate] --> B{Default LLM provider?}
  B -- no --> X[Button disabled + hint to Settings > AI > LLM]
  B -- yes --> C[Render template in one pass, disable UI, show Generating]
  C --> D[Send request 1]
  D -- transport error --> E[Show mapped error, 0 drafts]
  D -- response --> F{Parse: fences stripped, first array, valid items >= 1?}
  F -- yes --> G[Keep first COUNT items]
  F -- no --> H[Send request 2 with raw reply + correction message]
  H -- transport error --> E
  H -- response --> I{Valid?}
  I -- yes --> G
  I -- no --> J[Error dialog: raw response first 2000 chars + Copy, 0 drafts]
  G --> K[One transaction: posts source llm + post_targets draft]
  K -- fails --> L[Rollback, show error, 0 drafts]
  K -- ok --> M[Drafts listed; show 'Got N of COUNT' if N < COUNT]
```

## Acceptance criteria

### AC-1

- **Given** the built-in 'Default (English)' template
- **When** the user edits and saves it, restarts the app, then clicks 'Reset to default'
- **Then** the edit is still there after restart, reset restores the exact built-in text, and the built-in has no Delete action

### AC-2

- **Given** the Prompts settings
- **When** the user adds a custom template 'Promo', edits it, then deletes it
- **Then** 'Promo' appears in the template list and in the Generate dialog after save and is gone from both after delete; saving a second template named 'Promo' is blocked with 'Name already exists'

### AC-3

- **Given** a template containing {{unknown}} or {{account_name}}
- **When** it is saved
- **Then** save is blocked with 'Unknown variable: unknown' (or 'Unknown variable: account_name'); a template using {{ topic }} with spaces saves successfully

### AC-4

- **Given** a template 'About {{topic}} in {{language}}' and topic '{{language}} tips'
- **When** it is rendered with language 'English'
- **Then** the result is exactly 'About {{language}} tips in English' (one-pass substitution)

### AC-5

- **Given** an empty DB, a default OpenAI-compatible LLM pointing to a mock server returning a JSON array of 5 objects, topic 'coffee', count 5
- **When** Generate is clicked
- **Then** the captured request contains 'coffee' and '5' in the prompt and max output tokens 8192, exactly 5 posts with status draft and source llm exist, and all 5 are listed on the Posts page

### AC-6

- **Given** 2 target accounts selected and count 3
- **When** generation succeeds
- **Then** each of the 3 drafts has exactly 2 post_targets rows with status draft; if the DB write fails part-way, 0 posts and 0 post_targets rows are left

### AC-7

- **Given** an LLM reply of prose + ```json fenced array of 3 items (objects or plain strings)
- **When** it is parsed with count 3
- **Then** it is accepted on the first try: 1 request, 3 drafts

### AC-8

- **Given** count 5
- **When** the LLM returns 3 valid items / 8 valid items / an empty array
- **Then** 3 drafts and the message 'Got 3 of 5' / 5 drafts (first 5 kept) / the response is invalid and the retry is sent

### AC-9

- **Given** an array with items of empty text, text of 63,207 chars, a link 'ftp://x', and 2 valid items
- **When** it is parsed with count 5
- **Then** only the 2 valid items become drafts and 'Got 2 of 5' is shown; an array with only invalid items is treated as an invalid response

### AC-10

- **Given** the LLM returns non-JSON text twice
- **When** Generate is clicked
- **Then** exactly 2 requests are sent, the second contains the first raw reply and the correction message, 0 drafts are created, and the error dialog shows the first 2,000 chars of the second raw response with a 'Copy full response' button

### AC-11

- **Given** the provider returns HTTP 401, 429, 500, a network error, or does not answer within 60 s
- **When** Generate is clicked
- **Then** exactly 1 request is sent, 0 drafts are created, and the mapped message is shown (e.g. 'Rate limited by the provider. Try again later' for 429, 'Request timed out after 60 s' for timeout)

### AC-12

- **Given** a slow mock LLM (3 s)
- **When** the user double-clicks Generate
- **Then** only 1 request is sent, the Generate button is disabled and 'Generating…' is visible until it finishes, and drafts are created only once

### AC-13

- **Given** no default LLM provider (none configured, or providers exist but none is default)
- **When** the Posts page opens
- **Then** 'Generate with AI' is disabled with the hint 'Set up an LLM provider'; clicking the hint opens Settings > AI > LLM; after a default provider is set, the button is enabled without restarting

### AC-14

- **Given** the UI language is Vietnamese
- **When** the Generate dialog opens
- **Then** template 'Default (Vietnamese)', language 'Vietnamese', tone 'friendly' and count 5 are preselected; Generate is disabled while topic is empty or count is outside 1-20

## Test cases

### TC-1: Edit and reset built-in template

- Covers: AC-1
- Precondition: Temp DB with seeded built-ins
- Steps: Save edited English default, reopen repo on same DB file, read it, reset, read again; check delete is rejected for built-ins
- Expected: Edit persisted after reopen; reset equals built-in text; delete of built-in throws
- Command: `npx vitest run tests/unit/prompts/templates.test.ts -t TC-1`

### TC-2: Unknown variables rejected, spaced variable accepted

- Covers: AC-3
- Precondition: Template validator
- Steps: Validate templates containing {{unknown}}, {{account_name}}, and {{ topic }}
- Expected: Errors 'Unknown variable: unknown' and 'Unknown variable: account_name'; {{ topic }} is valid
- Command: `npx vitest run tests/unit/prompts/templates.test.ts -t TC-2`

### TC-3: Generate 5 drafts end to end with targets

- Covers: AC-5, AC-6
- Precondition: Empty DB; 2 accounts; default OpenAI-compatible provider whose base URL points to a local mock server that captures request bodies and returns a JSON array of 5 objects
- Steps: Open Posts > Generate with AI, topic 'coffee', count 5, select both accounts, click Generate; read captured request; query posts and post_targets via IPC; take screenshot
- Expected: Captured prompt contains 'coffee' and '5', max tokens 8192; exactly 5 posts with status draft and source llm; 10 post_targets rows with status draft; 5 drafts listed in screenshot
- Command: `npx playwright test tests/e2e/llm-generate.spec.ts -g TC-3`

### TC-4: Invalid JSON retry then fail (service)

- Covers: AC-10
- Precondition: Mock LLM client returns plain text twice; temp DB
- Steps: Run generation service with count 5
- Expected: 2 calls; second call messages include first raw reply and correction message; 0 posts; result error contains raw text; logged copy is redacted and at most 2,000 chars
- Command: `npx vitest run tests/unit/prompts/generate-posts.test.ts -t TC-4`

### TC-5: Disabled without default LLM, hint navigates, enables live

- Covers: AC-13
- Precondition: One LLM provider exists but none is default
- Steps: Open Posts, screenshot; click hint; assert Settings > AI > LLM is shown; set provider as default; return to Posts without restart, screenshot
- Expected: Button disabled with 'Set up an LLM provider'; hint opens Settings > AI > LLM; button enabled afterwards
- Command: `npx playwright test tests/e2e/llm-generate.spec.ts -g TC-5`

### TC-6: Custom template add, edit, delete, duplicate name

- Covers: AC-2
- Precondition: Temp DB
- Steps: Create 'Promo', update body, try creating another 'Promo', delete 'Promo', list templates
- Expected: Create and update succeed; duplicate rejected with 'Name already exists'; after delete list has only the 2 built-ins
- Command: `npx vitest run tests/unit/prompts/templates.test.ts -t TC-6`

### TC-7: One-pass substitution

- Covers: AC-4
- Precondition: Template renderer
- Steps: Render 'About {{topic}} in {{language}}' with topic '{{language}} tips', language 'English'
- Expected: Output is exactly 'About {{language}} tips in English'
- Command: `npx vitest run tests/unit/prompts/templates.test.ts -t TC-7`

### TC-8: Fenced JSON with prose accepted first try

- Covers: AC-7
- Precondition: Mock LLM returns 'Here you go:\n```json\n[{"text":"a"},"b",{"text":"c","link":"https://x.com"}]\n```\nEnjoy'
- Steps: Run generation service with count 3
- Expected: 1 call; 3 drafts with texts a, b, c; third has link https://x.com
- Command: `npx vitest run tests/unit/prompts/generate-posts.test.ts -t TC-8`

### TC-9: Count mismatch handling

- Covers: AC-8
- Precondition: Mock LLM; count 5
- Steps: Run service three times: reply with 3 items; reply with 8 items; reply with [] then a valid array of 5
- Expected: 3 drafts and message 'Got 3 of 5'; 5 drafts equal to first 5 items; empty array triggers a 2nd call and then 5 drafts
- Command: `npx vitest run tests/unit/prompts/generate-posts.test.ts -t TC-9`

### TC-10: Invalid items dropped

- Covers: AC-9
- Precondition: Mock LLM; count 5
- Steps: Reply with items: empty text, 63,207-char text, link 'ftp://x', and 2 valid items; then run again with a reply of only invalid items twice
- Expected: First run: 2 drafts, 'Got 2 of 5'; second run: 2 calls, 0 drafts, invalid-response error
- Command: `npx vitest run tests/unit/prompts/generate-posts.test.ts -t TC-10`

### TC-11: Transport errors fail at once

- Covers: AC-11
- Precondition: Mock LLM client raising 401, 429, 500, network error, and timeout
- Steps: Run the service once per error
- Expected: Each run: 1 call, 0 posts, messages 'Authentication failed. Check the API key in Settings > AI', 'Rate limited by the provider. Try again later', 'Provider error (HTTP 500)', 'Network error: <detail>', 'Request timed out after 60 s'
- Command: `npx vitest run tests/unit/prompts/generate-posts.test.ts -t TC-11`

### TC-12: Transaction rollback

- Covers: AC-6
- Precondition: Temp DB with 2 accounts; posts repo patched to throw on the 2nd post_targets insert; mock LLM returns 3 items
- Steps: Run service with count 3 and both accounts as targets
- Expected: Service returns an error; 0 posts and 0 post_targets rows in DB
- Command: `npx vitest run tests/unit/prompts/generate-posts.test.ts -t TC-12`

### TC-13: Invalid JSON error dialog in UI

- Covers: AC-10
- Precondition: Default provider pointing to mock server that returns a 3,000-char plain text body twice
- Steps: Generate with topic 'coffee'; screenshot the error dialog; click 'Copy full response'; read clipboard
- Expected: Mock received 2 requests; dialog box shows exactly the first 2,000 chars; clipboard has all 3,000 chars; Posts list has 0 drafts
- Command: `npx playwright test tests/e2e/llm-generate.spec.ts -g TC-13`

### TC-14: Double-click sends one request

- Covers: AC-12
- Precondition: Mock server delays 3 s then returns 2 items
- Steps: Double-click Generate; screenshot while pending; wait for completion
- Expected: Button disabled and 'Generating…' visible during the wait; mock received 1 request; exactly 2 drafts
- Command: `npx playwright test tests/e2e/llm-generate.spec.ts -g TC-14`

### TC-15: Dialog defaults and form validation

- Covers: AC-14
- Precondition: UI language Vietnamese; default LLM provider set
- Steps: Open Generate dialog, screenshot; clear topic; set count 0, then 21, then 20 with a topic
- Expected: Preselected Default (Vietnamese), language 'Vietnamese', tone 'friendly', count 5; Generate disabled for empty topic, 0 and 21; enabled for 20 with topic
- Command: `npx playwright test tests/e2e/llm-generate.spec.ts -g TC-15`
