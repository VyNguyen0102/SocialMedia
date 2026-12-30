# SOC-19: Phase 3: Excel import with template, validation and error report

- Status: Done
- Depends on: [SOC-14](SOC-14.md)
- Spec: v1 (draft)

## Implementation notes

- Rows that the posting limits refuse stay drafts and are counted.
- `exceljs` has known audit findings (unzipper, uuid). The app only reads .xlsx files from memory and never extracts them to disk.

## Description

Template .xlsx (exceljs) with sheet 'Posts' columns: text, link, media (local paths or http(s) URLs separated by |), accounts (account names or #tag separated by |), schedule_time (YYYY-MM-DD HH:mm, local time, optional), and sheet 'Instructions'. Import: check header, max 1000 rows, validate each row, show summary and row errors, 'Download error report' (.xlsx = original rows + 'errors' column), 'Import valid rows'. Valid rows become drafts, or scheduled targets when schedule_time is set (respecting queue rules once the scheduling task exists). Media URLs are downloaded into the library.

## Workflow

Multi-step import with validation branches and partial import.

```mermaid
flowchart TD
  A[Choose file] --> B{xlsx and header ok?}
  B -->|no| X[Reject: list missing columns or bad file]
  B -->|yes| C{rows <= 1000?}
  C -->|no| Y[Reject: too many rows]
  C -->|yes| D[Validate each row]
  D --> E[Summary: N valid, M errors]
  E --> F[Download error report]
  E --> G[Import valid rows]
  G --> H[Drafts or scheduled targets created]
```

## Acceptance criteria

### AC-1

- **Given** the import dialog
- **When** 'Download template' is clicked
- **Then** an .xlsx is saved with sheet 'Posts' (exact header row text, link, media, accounts, schedule_time and 2 example rows) and sheet 'Instructions'

### AC-2

- **Given** a file with rows having: no text and no media, unknown account, invalid date, past date, missing media file, text over 63,206 chars
- **When** it is validated
- **Then** each row gets its specific error message with row number and column

### AC-3

- **Given** 3 valid and 2 invalid rows
- **When** 'Download error report' is clicked
- **Then** the saved .xlsx has all 5 rows plus an 'errors' column filled only for the 2 invalid rows

### AC-4

- **Given** 3 valid rows (one with schedule_time)
- **When** 'Import valid rows' is clicked
- **Then** 3 posts are created with source excel; 2 as drafts and 1 with scheduled targets

### AC-5

- **Given** a file missing the 'accounts' column, a .docx file, or 1001 data rows
- **When** it is chosen
- **Then** the file is rejected with 'Missing columns: accounts', 'Not an .xlsx file' or 'Max 1000 rows'

### AC-6

- **Given** accounts cell '#Food|Shop A'
- **When** it is validated
- **Then** it resolves to all accounts tagged Food plus account 'Shop A'

## Test cases

### TC-1: Template content

- Covers: AC-1
- Precondition: Template generator
- Steps: Generate and read back
- Expected: Header, 2 examples, Instructions sheet
- Command: `npx vitest run tests/unit/import/excel-template.test.ts -t TC-1`

### TC-2: Row validation errors

- Covers: AC-2
- Precondition: Fixture with 6 bad rows, seeded accounts
- Steps: Validate
- Expected: 6 specific errors with row and column
- Command: `npx vitest run tests/unit/import/excel-validate.test.ts -t TC-2`

### TC-3: Error report file

- Covers: AC-3
- Precondition: 3 valid + 2 invalid fixture
- Steps: Build report, read back
- Expected: 5 rows, errors only on 2
- Command: `npx vitest run tests/unit/import/excel-report.test.ts -t TC-3`

### TC-4: Import valid rows via UI

- Covers: AC-4
- Precondition: Mixed fixture, seeded accounts
- Steps: Import file, view summary, import valid, screenshot
- Expected: Summary 3/2, 3 posts created
- Command: `npx playwright test tests/e2e/excel-import.spec.ts -g TC-4`

### TC-5: Rejected files

- Covers: AC-5
- Precondition: Three bad fixtures
- Steps: Parse each
- Expected: Three specific rejections
- Command: `npx vitest run tests/unit/import/excel-validate.test.ts -t TC-5`

### TC-6: Tag and name resolution

- Covers: AC-6
- Precondition: Seeded tagged accounts
- Steps: Validate accounts cell
- Expected: Union of tag members and named account
- Command: `npx vitest run tests/unit/import/excel-validate.test.ts -t TC-6`
