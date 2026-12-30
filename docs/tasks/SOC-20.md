# SOC-20: Phase 3: Ready-made chatbot prompt for building the import file, plus Paste answer

- Status: Done
- Depends on: [SOC-19](SOC-19.md)
- Spec: v2 (draft)

## Implementation notes

- Done as described, on the import page.

## Description

The import dialog (SOC-19) gets a 'Prompt for chatbot' panel and a 'Paste answer' box.

Prompt panel fields:
- Topic: free text, optional.
- Number of posts: integer 1-1000 (SOC-19 row limit), default 10. Empty, 0, negative, decimal or over 1000 shows a field error and disables Copy.
- Accounts: multi-select of existing account names and #tags (tags shown and inserted as '#tag'). The selected values are joined with '|' in selection order and inserted exactly. Accounts whose name contains '|' are shown disabled with the hint 'Name contains |, rename it to use import'. With nothing selected, Copy still works and the prompt tells the chatbot to leave the accounts column empty (the user fills it later; SOC-19 validation reports it if required).
- Post language: select English / Vietnamese, default = current UI language. It sets the language of the post text only.
- Start date / End date: optional (YYYY-MM-DD pickers). Both or neither must be filled. End must not be before start; start must not be before today. If both are filled, the prompt tells the chatbot to set schedule_time between start 00:00 and end 23:59 in format YYYY-MM-DD HH:mm. If both are empty, the prompt tells the chatbot to leave schedule_time blank.
- Copy button: copies the built prompt to the clipboard and shows 'Copied'.

Prompt content:
- The UI language (English or Vietnamese) sets the language of the prompt's instructions.
- Built by a pure function buildChatbotPrompt(input, uiLang) from the same column definition module SOC-19 uses for the template. For each column there is its own line starting with '- <column_name>:' followed by its explanation.
- States the date format YYYY-MM-DD HH:mm and that multiple values in one cell are separated by '|'.
- Tells the chatbot to copy the accounts value exactly, character for character.
- Tells the chatbot to leave the media column empty and never invent file paths or URLs.
- Output format: exactly one code block, tab-separated values, first row = header with the column names in template order, one row per post, no tab characters inside cells, line breaks inside a cell written as the two characters \n.
- User values are inserted literally (no template processing of user input, no String.replace special patterns), so text such as '{{x}}' or '$&' stays as typed. The final prompt contains no unfilled '{{' or '}}' placeholders from the app's template.
- Empty topic: a line asking the chatbot to choose varied topics itself.

Paste answer box:
- A textarea plus 'Check and import' button. The parser accepts the answer with or without the surrounding code fence and text outside it, splits rows on newlines and cells on tabs, maps cells by header name, converts \n in cells to real line breaks, and passes the rows to the SOC-19 validator. Valid rows go to the same preview/import step as an .xlsx file; errors use the same SOC-19 error report.
- Missing or unknown header columns: show an error listing them and import nothing.

## Acceptance criteria

### AC-1

- **Given** the column definition module used by SOC-19
- **When** the prompt is built with uiLang en and with uiLang vi
- **Then** for every column in that module there is a line starting with '- <column_name>:' followed by non-empty explanation text, and both prompts contain 'YYYY-MM-DD HH:mm' and the '|' separator rule

### AC-2

- **Given** UI language English and Post language Vietnamese
- **When** the prompt is built
- **Then** the instruction text is the English template and the prompt contains the English sentence asking for all post text in Vietnamese

### AC-3

- **Given** topic 'summer sale', 10 posts, accounts 'Shop A' and 'Shop B' selected, Post language Vietnamese
- **When** Copy is clicked
- **Then** the clipboard holds the prompt containing exactly 'summer sale', '10', 'Shop A|Shop B' and the Vietnamese language instruction, an instruction to copy the accounts value exactly, and no '{{' or '}}'

### AC-4

- **Given** topic '{{count}} $& deal $1'
- **When** the prompt is built
- **Then** the prompt contains '{{count}} $& deal $1' exactly once, unchanged, and the rest of the prompt has no unfilled app placeholders

### AC-5

- **Given** empty topic
- **When** Copy is clicked
- **Then** the copied prompt contains the line asking the chatbot to choose varied topics itself and no '{{' or '}}'

### AC-6

- **Given** the Number of posts field
- **When** the value is empty, 0, -1, 2.5 or 1001
- **Then** a field error 'Enter a whole number from 1 to 1000' is shown and Copy is disabled; values 1, 10 and 1000 are accepted; a fresh panel shows 10

### AC-7

- **Given** no account selected
- **When** the prompt is built
- **Then** it tells the chatbot to leave the accounts column empty and Copy is enabled

### AC-8

- **Given** accounts 'Shop|One' and 'Shop B' and tag 'sale' exist
- **When** the Accounts multi-select is opened
- **Then** 'Shop|One' is disabled with hint 'Name contains |, rename it to use import', '#sale' is selectable, and selecting 'Shop B' and '#sale' inserts 'Shop B|#sale'

### AC-9

- **Given** start 2027-01-05 and end 2027-01-10 with today 2026-12-29
- **When** the prompt is built
- **Then** it tells the chatbot to set schedule_time between 2027-01-05 00:00 and 2027-01-10 23:59 in format YYYY-MM-DD HH:mm

### AC-10

- **Given** both dates empty
- **When** the prompt is built
- **Then** it tells the chatbot to leave schedule_time blank and contains no date range sentence

### AC-11

- **Given** only one date filled, or end before start, or start before today
- **When** the fields are validated
- **Then** a field error is shown ('Fill both dates or none', 'End date must be on or after start date', 'Start date cannot be in the past') and Copy is disabled

### AC-12

- **Given** any valid input
- **When** the prompt is built
- **Then** it contains the instruction to leave the media column empty and never invent file paths or URLs, and the output instruction: one code block, tab-separated, header row with the column names in template order, one row per post, no tabs inside cells, line breaks written as \n

### AC-13

- **Given** a sample chatbot answer fixture in the requested format (code fence, header in template order, 3 rows, one text with \n, schedule_time inside the range, empty media)
- **When** it is parsed and passed to the SOC-19 validator
- **Then** 3 rows are returned with 0 errors and the text with \n contains a real line break

### AC-14

- **Given** a pasted answer whose header lacks one template column and has an extra column 'foo'
- **When** 'Check and import' is clicked
- **Then** an error lists the missing column and 'foo', and no posts are created

### AC-15

- **Given** the import dialog with the Paste answer box
- **When** a valid 2-row answer is pasted and 'Check and import' is clicked
- **Then** the SOC-19 preview shows 2 rows; after confirming, 2 posts exist in the Posts list

## Test cases

### TC-1: Every column has its own explanation line (en and vi)

- Covers: AC-1
- Precondition: Column definition module from SOC-19 imported in the test, no hardcoded list
- Steps: Build prompt with uiLang en and vi; for each column from the module, search for a line matching '^- <name>: .+'
- Expected: Every column has a matching line in both languages; 'YYYY-MM-DD HH:mm' and the '|' rule present; adding a column to the module without a prompt explanation makes the test fail
- Command: `npx vitest run tests/unit/import/chatbot-prompt.test.ts -t TC-1`

### TC-2: Copy filled prompt from the dialog

- Covers: AC-3
- Precondition: App running with accounts 'Shop A' and 'Shop B', import dialog open, UI English
- Steps: Enter topic 'summer sale', count 10, select Shop A then Shop B, Post language Vietnamese, click Copy, read clipboard, save screenshot
- Expected: Clipboard contains 'summer sale', '10', 'Shop A|Shop B', the Vietnamese language instruction and the copy-exactly instruction; no '{{' or '}}'; 'Copied' shown
- Command: `npx playwright test tests/e2e/chatbot-prompt.spec.ts -g TC-2`

### TC-3: Empty topic placeholder

- Covers: AC-5
- Precondition: Prompt builder
- Steps: Build with topic '' and with topic '   '
- Expected: Choose-topics line present, no '{{' or '}}'
- Command: `npx vitest run tests/unit/import/chatbot-prompt.test.ts -t TC-3`

### TC-4: UI English, posts in Vietnamese

- Covers: AC-2
- Precondition: Prompt builder
- Steps: Build with uiLang en, postLanguage vi
- Expected: English instruction template used; contains the English sentence requesting Vietnamese post text; does not contain the Vietnamese instruction template
- Command: `npx vitest run tests/unit/import/chatbot-prompt.test.ts -t TC-4`

### TC-5: User input inserted literally

- Covers: AC-4
- Precondition: Prompt builder
- Steps: Build with topic '{{count}} $& deal $1' and account name 'A $& B'
- Expected: Both strings appear exactly once and unchanged; no other '{{' or '}}' in the prompt
- Command: `npx vitest run tests/unit/import/chatbot-prompt.test.ts -t TC-5`

### TC-6: Number of posts validation

- Covers: AC-6
- Precondition: Import dialog open
- Steps: Check default; enter '', 0, -1, 2.5, 1001 and check error and Copy state; enter 1, 10, 1000; save screenshot of an error state
- Expected: Default 10; invalid values show the error and disable Copy; valid values enable Copy
- Command: `npx playwright test tests/e2e/chatbot-prompt.spec.ts -g TC-6`

### TC-7: No accounts selected

- Covers: AC-7
- Precondition: Prompt builder
- Steps: Build with accounts []
- Expected: Leave-accounts-empty instruction present; builder returns ok
- Command: `npx vitest run tests/unit/import/chatbot-prompt.test.ts -t TC-7`

### TC-8: Accounts picker with '|' names and tags

- Covers: AC-8
- Precondition: Accounts 'Shop|One', 'Shop B' and tag 'sale' exist; import dialog open
- Steps: Open Accounts multi-select, hover 'Shop|One', select 'Shop B' and '#sale', copy, read clipboard, save screenshot
- Expected: 'Shop|One' disabled with the hint; clipboard contains 'Shop B|#sale'
- Command: `npx playwright test tests/e2e/chatbot-prompt.spec.ts -g TC-8`

### TC-9: Date range and blank schedule_time

- Covers: AC-9, AC-10
- Precondition: Prompt builder with today fixed to 2026-12-29
- Steps: Build with 2027-01-05..2027-01-10; build with no dates
- Expected: First contains '2027-01-05 00:00' and '2027-01-10 23:59'; second contains the leave-schedule_time-blank line and no range sentence
- Command: `npx vitest run tests/unit/import/chatbot-prompt.test.ts -t TC-9`

### TC-10: Invalid date inputs

- Covers: AC-11
- Precondition: Prompt input validator with today fixed to 2026-12-29
- Steps: Validate only start; only end; start 2027-01-10 end 2027-01-05; start 2026-12-01 end 2027-01-05
- Expected: Errors 'Fill both dates or none' (x2), 'End date must be on or after start date', 'Start date cannot be in the past'; canCopy false
- Command: `npx vitest run tests/unit/import/chatbot-prompt.test.ts -t TC-10`

### TC-11: Media and output format instructions

- Covers: AC-12
- Precondition: Prompt builder
- Steps: Build en and vi with valid input
- Expected: Both contain the media-empty / never-invent-URLs instruction and the TSV code block instruction; the header line given in the prompt equals the module's column names joined by tab in template order
- Command: `npx vitest run tests/unit/import/chatbot-prompt.test.ts -t TC-11`

### TC-12: Sample answer passes SOC-19 validator

- Covers: AC-13
- Precondition: Fixture tests/fixtures/chatbot-answer.txt built from the module's column order; accounts Shop A and Shop B exist in a test DB
- Steps: Parse fixture with parseChatbotAnswer, pass rows to the SOC-19 validator
- Expected: 3 rows, 0 errors, row with \n has a real line break, media empty
- Command: `npx vitest run tests/unit/import/chatbot-answer.test.ts -t TC-12`

### TC-13: Wrong header rejected

- Covers: AC-14
- Precondition: Parser
- Steps: Parse an answer missing one column and having extra column 'foo'; also an answer without code fence
- Expected: First returns a header error naming the missing column and 'foo' with 0 rows; second (valid, no fence) parses fine
- Command: `npx vitest run tests/unit/import/chatbot-answer.test.ts -t TC-13`

### TC-14: Paste answer imports posts

- Covers: AC-15
- Precondition: App running with accounts Shop A and Shop B, import dialog open
- Steps: Paste a valid 2-row answer, click 'Check and import', confirm preview, open Posts, save screenshots
- Expected: Preview shows 2 rows; Posts list has the 2 new posts
- Command: `npx playwright test tests/e2e/chatbot-prompt.spec.ts -g TC-14`
