# SOC-16: Phase 3: AI provider framework and LLM providers

- Status: Done
- Depends on: [SOC-3](SOC-3.md), [SOC-4](SOC-4.md)
- Spec: v2 (draft)

## Implementation notes

- From SOC-3: secret names cannot contain `:`. Use `ai-provider.<id>` (the form SOC-35 expects) instead of `ai-provider:<id>`.
- Keys are shown as `****7890`. All kinds of providers are on one AI page. Secrets are named `ai-provider.<id>`.
- No provider was tried with a real key.

## Description

Generic provider registry for kinds llm, image and video. Table ai_providers (id, kind, type, name, base_url, model, options JSON, is_default, created_at, updated_at). The API key is stored in the secret store under "ai-provider:<id>", never in SQLite. Defaults are per kind. This task adds the LLM adapters and the Settings > AI > LLM UI.

LLM types and presets (base URL includes the version path, trailing "/" trimmed, editable for every type):
- Claude: https://api.anthropic.com/v1 -> POST {base}/messages, headers x-api-key and anthropic-version: 2023-06-01. Key required.
- OpenAI: https://api.openai.com/v1 -> POST {base}/chat/completions. Key required.
- Gemini: https://generativelanguage.googleapis.com/v1beta -> POST {base}/models/{model}:generateContent, key in the x-goog-api-key header (never in the ?key= query). Key required.
- OpenRouter: https://openrouter.ai/api/v1, DeepSeek: https://api.deepseek.com/v1, Groq: https://api.groq.com/openai/v1. OpenAI-compatible adapter. Key required.
- Ollama: http://localhost:11434/v1, LM Studio: http://localhost:1234/v1, Custom: empty. OpenAI-compatible adapter. Key optional.
OpenAI and OpenAI-compatible adapters send "Authorization: Bearer <key>" only when a key is set; with no key the header is left out.

Adapter contract (used by SOC-17 and later tasks):
generate({ prompt: string, system?: string, maxTokens?: number = 1024, temperature?: number (omitted from the request when not set), json?: boolean = false, signal?: AbortSignal }) -> { text: string, model: string (model reported by the API, else the configured one), finishReason?: string }.
Errors are thrown as LlmError { code, status?, message }, with code one of: invalid_config, network, timeout, auth (401/403), not_found (404), rate_limited (429), http (other 4xx/5xx), bad_response (malformed JSON, missing fields or empty text), blocked (content blocked by the provider). The message includes the HTTP status and the provider's error message (error.message from the JSON body, else the first 300 characters of the body). The API key is replaced by its mask in every message.
Text extraction: Claude joins all content blocks of type "text" in order; OpenAI types use choices[0].message.content; Gemini joins candidates[0].content.parts[].text. Empty or whitespace-only text is bad_response "Empty response", never an empty string. Gemini promptFeedback.blockReason, or finishReason SAFETY / RECITATION / PROHIBITED_CONTENT / BLOCKLIST with no text, is blocked with the reason in the message.
JSON option: json=true sends response_format {"type":"json_object"} for OpenAI, OpenRouter, DeepSeek and Groq; generationConfig.responseMimeType "application/json" for Gemini; for Claude, Ollama, LM Studio and Custom it appends "Respond with valid JSON only." to the system prompt. The adapter returns the raw text and does not parse JSON.

Timeouts: request timeout is a per-provider option timeoutSec (default 120, allowed 10 to 600), shown in the form. Test connection timeout is a fixed 30 s. Both use an injectable timer/AbortSignal so tests run with fake timers in well under Vitest's 5 s default.

Test connection sends a real generate with the configured model: prompt "ping", maxTokens 16, no JSON. So a wrong model name or a model not pulled in Ollama fails with 404. It runs on the current form values, saved or unsaved; when editing with an empty key field, the main process uses the stored key of that provider.

## Acceptance criteria

### AC-1

- **Given** Settings > AI > LLM
- **When** the user clicks 'Add provider' and picks a type
- **Then** the type list has exactly Claude, OpenAI, Gemini, OpenRouter, DeepSeek, Groq, Ollama, LM Studio, Custom; the base URL field is prefilled with the preset URL from the description (empty for Custom); the form has Name, Model, API key and Request timeout (default 120 s) fields; the API key is marked required for Claude, OpenAI, Gemini, OpenRouter, DeepSeek and Groq and optional for Ollama, LM Studio and Custom

### AC-2

- **Given** the add or edit provider form
- **When** the user clicks Save with an empty name, a name already used by another LLM provider, an empty model, a base URL that is not an absolute http:// or https:// URL, a missing required API key, or a timeout outside 10 to 600 s
- **Then** nothing is saved and an error message is shown under each invalid field; the same rules are enforced again in the main process save handler, which returns invalid_config

### AC-3

- **Given** a saved provider with a stored key
- **When** the user edits it and saves with the API key field empty, or with a new key, or deletes the provider
- **Then** an empty key field keeps the stored key unchanged; a new key replaces the stored key in the secret store; delete (after a confirm dialog) removes the ai_providers row and the secret 'ai-provider:<id>' from the secret store

### AC-4

- **Given** LLM, image and video providers
- **When** the first LLM provider is added, the user clicks 'Set as default' on another one, or the default LLM provider is deleted
- **Then** the first provider of a kind becomes default; 'Set as default' makes the chosen one the only default of its kind; deleting the default makes the remaining provider of the same kind with the oldest created_at (ties: lowest id) the default, or no default when none is left; there is always exactly one default per non-empty kind; changes to LLM defaults never change image or video defaults

### AC-5

- **Given** a configured provider (saved or unsaved form values)
- **When** 'Test connection' is clicked and the API answers 200 with text
- **Then** the app sends one generate request with the configured model, prompt 'ping' and max tokens 16, and shows 'Connected' with the model name the API reports (the configured model when the API reports none)

### AC-6

- **Given** a configured provider
- **When** 'Test connection' fails
- **Then** the shown message is: connection refused or DNS failure -> 'Cannot connect to <base URL>. Is the server running?'; 401/403 -> 'Authentication failed (HTTP <status>): <provider message>'; 404 -> 'Model or endpoint not found (HTTP 404): <provider message>'; 429 -> 'Rate limited (HTTP 429): <provider message>'; any other 4xx/5xx -> 'HTTP <status>: <provider message>'; malformed JSON or empty text -> 'Invalid response from provider'; Gemini blocked -> 'Blocked by provider: <reason>'; invalid base URL -> 'Invalid base URL' and no request is sent; no answer within 30 s -> 'Timed out after 30 s'

### AC-7

- **Given** each LLM type and a mock HTTP server
- **When** generate({prompt, system, maxTokens, temperature}) is called
- **Then** Claude sends POST {base}/messages with x-api-key, anthropic-version: 2023-06-01, body {model, max_tokens (1024 when not given), system, messages:[{role:'user',content:prompt}], temperature only when set}; OpenAI-type adapters send POST {base}/chat/completions with messages [system?, user], max_tokens and Authorization: Bearer <key> only when a key is set; Gemini sends POST {base}/models/{model}:generateContent with x-goog-api-key, systemInstruction, contents and generationConfig.maxOutputTokens, and the URL contains no 'key=' query parameter

### AC-8

- **Given** an adapter and a mock response
- **When** the response has several text blocks or parts, empty text, malformed JSON, or a Gemini block (promptFeedback.blockReason or finishReason SAFETY with no text)
- **Then** several blocks or parts are joined in order into one string; empty or whitespace-only text throws LlmError bad_response; malformed JSON throws bad_response; a Gemini block throws LlmError blocked with the reason; generate never returns an empty string

### AC-9

- **Given** generate is called with json: true
- **When** the request is sent
- **Then** OpenAI, OpenRouter, DeepSeek and Groq include response_format {type:'json_object'}; Gemini includes generationConfig.responseMimeType 'application/json'; Claude, Ollama, LM Studio and Custom append 'Respond with valid JSON only.' to the system prompt and send no response_format; the raw text is returned unparsed

### AC-10

- **Given** a provider with timeoutSec set (default 120)
- **When** generate gets no response within timeoutSec
- **Then** the request is aborted and generate throws LlmError code 'timeout' with message 'Timed out after <timeoutSec> s'; a response arriving just before the limit succeeds

### AC-11

- **Given** a saved provider with key 'test-key-7890'
- **When** the renderer calls any provider IPC (list, get, save, delete, set default, test connection) including error results, and the provider's error body echoes the key
- **Then** responses carry only a mask ('••••' plus the last 4 characters, or only '••••' when the key is shorter than 8 characters) and a hasKey flag; the full key string appears in no IPC response, error message or log line

## Test cases

### TC-1: Provider form: presets, validation, default, edit

- Covers: AC-1, AC-2, AC-3, AC-4
- Precondition: App launched with a temp user data dir and an in-memory secret store; tests named 'TC-1 ...'; screenshots saved to CTT_EVIDENCE_DIR (temp folder when unset)
- Steps: 1. Open Settings > AI > LLM, click Add provider, select each of the 9 types, screenshot. 2. Save with empty name, empty model, base URL 'ftp://x', missing key for OpenAI, timeout 5; screenshot errors. 3. Save a valid Ollama provider without key and a valid OpenAI provider with key. 4. Click Set as default on OpenAI; screenshot. 5. Edit OpenAI, leave key empty, save; screenshot the masked key.
- Expected: 9 types in order with the preset URLs; key required only for the 6 cloud types; each invalid field shows its error and nothing is saved; Ollama saved without key and becomes default; after Set as default only OpenAI shows the Default badge; after edit the mask is unchanged
- Command: `npx playwright test tests/e2e/llm-settings.spec.ts -g TC-1`

### TC-2: Test connection: success and every failure case

- Covers: AC-5, AC-6
- Precondition: Local mock HTTP server with routes answering 200 (with and without a model field), 401, 403, 404 'model not found', 429, 500, malformed JSON, empty text and a Gemini SAFETY block, plus one route that never answers; a closed port for connection refused; vi.useFakeTimers for the 30 s timeout; tests named 'TC-2 ...'
- Steps: Run testConnection for each route, for the closed port, for base URL 'not a url', and on unsaved form values; for the never-answering route advance fake timers by 30 s
- Expected: Request body has the configured model, prompt 'ping', max tokens 16; 'Connected' with the reported model (or configured model); each failure shows exactly the AC-6 message with status and provider message; invalid base URL sends no request; timeout shows 'Timed out after 30 s'; the suite finishes in under 5 s
- Command: `npx vitest run tests/unit/ai/llm-test-connection.test.ts -t TC-2`

### TC-3: Registry CRUD, secrets and per-kind defaults

- Covers: AC-3, AC-4
- Precondition: Temp SQLite DB with migrations applied and an in-memory secret store; tests named 'TC-3 ...'
- Steps: 1. Add image provider I1 and video provider V1. 2. Add LLM A, then B, then C (increasing created_at). 3. Set B default. 4. Edit B with empty key, then with a new key. 5. Delete B. 6. Delete A, then C. 7. Try to save with invalid fields.
- Expected: A default after step 2; only B default after step 3; key unchanged after empty edit and replaced after new key; after deleting B, A (oldest) is default and secret 'ai-provider:<B id>' is gone; no LLM default after deleting the last one; I1 and V1 stay default of their kinds throughout; invalid save returns invalid_config
- Command: `npx vitest run tests/unit/ai/provider-registry.test.ts -t TC-3`

### TC-4: Claude and Gemini adapters: request format, extraction, errors, JSON

- Covers: AC-7, AC-8, AC-9
- Precondition: Local mock HTTP server recording requests; tests named 'TC-4 ...'
- Steps: Call generate on Claude and Gemini with and without system, temperature, maxTokens and json; serve responses with two text blocks/parts, empty text, malformed JSON, Gemini blockReason and finishReason SAFETY
- Expected: Claude: POST /v1/messages, x-api-key, anthropic-version 2023-06-01, max_tokens 1024 by default, temperature only when set, JSON instruction in system when json=true. Gemini: POST /v1beta/models/{model}:generateContent, x-goog-api-key header, no 'key=' in URL, responseMimeType application/json when json=true. Blocks/parts joined in order; empty and malformed -> bad_response; blocks -> blocked with reason
- Command: `npx vitest run tests/unit/ai/llm-adapters.test.ts -t TC-4`

### TC-5: OpenAI and OpenAI-compatible adapters, error mapping and request timeout

- Covers: AC-7, AC-8, AC-9, AC-10
- Precondition: Local mock HTTP server recording requests; vi.useFakeTimers; tests named 'TC-5 ...'
- Steps: 1. Call generate for OpenAI (with key), Groq (with key) and Ollama, LM Studio and Custom (no key), with json true and false. 2. Serve 401, 404, 429, 500 and empty content. 3. Set timeoutSec 120 and 30, use a route that never answers, advance timers to just under and to the limit; repeat with a response just before the limit.
- Expected: POST {base}/chat/completions with base URL path kept (e.g. /v1/chat/completions, /openai/v1/chat/completions); Authorization Bearer only when a key is set; response_format only for OpenAI/OpenRouter/DeepSeek/Groq, JSON instruction for Ollama/LM Studio/Custom; choices[0].message.content returned; errors map to auth, not_found, rate_limited, http, bad_response with status and message; no answer -> LlmError timeout 'Timed out after 120 s' / '30 s'; early response succeeds
- Command: `npx vitest run tests/unit/ai/llm-adapters.test.ts -t TC-5`

### TC-6: API key never leaves the main process in plaintext

- Covers: AC-11
- Precondition: Temp DB, in-memory secret store, provider saved with key 'test-key-7890' plus one with key 'abc'; mock server whose 401 body echoes the key; log output captured; tests named 'TC-6 ...'
- Steps: Call the list, get, save, delete, set default and test connection IPC handlers (success and 401 error); JSON-serialize every response and error and the captured log
- Expected: No serialized response, error message or log line contains 'test-key-7890' or 'abc' as a key value; masks are '••••7890' and '••••'; hasKey is true
- Command: `npx vitest run tests/unit/ai/provider-registry.test.ts -t TC-6`
