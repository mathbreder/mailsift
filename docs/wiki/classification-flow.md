# Classification Flow

Step-by-step walkthrough of what happens when the user clicks the **"Classify with Ollama"** button.

---

## Flow diagram

```
User clicks button
         │
         ▼
┌─────────────────────┐
│  1. Read email       │
│  (ThunderbirdEmailReader)
└─────────┬───────────┘
          │
          ▼ (if fails → error notification)
┌─────────────────────┐
│  2. Detect injection │
│  (PromptInjectionDetector)
└─────────┬───────────┘
          │
     ┌────┴────┐
     │         │
   injected   clean
     │         │
     ▼         ▼
  blocks    ┌─────────────────────┐
  notify    │  3. Build prompt    │
     │      │  (buildClassificationPrompt)
     │      └─────────┬───────────┘
     │                │
     │      ┌─────────────────────┐
     │      │  4. Call Ollama     │
     │      │  (OllamaClient.chat)│
     │      └─────────┬───────────┘
     │                │
     │           ┌────┴────┐
     │           │         │
     │        fail      success
     │           │         │
     │           ▼         ▼
     │      ┌─────────────────────┐
     │      │  5. Validate resp.  │
     │      │  (organizational-v1 contract)
     │      └─────────┬───────────┘
     │                │
     │           ┌────┴────┐
     │           │         │
     │        invalid   valid
     │           │         │
     │           ▼         ▼
     │      ┌─────────────────────┐
     │      │  6. Apply tags      │
     │      │  (TagService)       │
     │      └─────────┬───────────┘
     │                │
     │           ┌────┴────┐
     │           │         │
     │        fail      success
     │           │         │
     │           ▼         ▼
     │      ┌─────────────────────┐
     │      │  7. Notify result   │
     │      └─────────────────────┘
```

---

## Detailed steps

### Step 1: Read selected email

**File:** `src/infrastructure/thunderbird/thunderbird-email-reader.ts`

The [ThunderbirdEmailReader](infrastructure/email-reader.md):

1. Queries the active mail tab via `browser.mailTabs.query()`
2. Gets the selected message via `browser.mailTabs.getSelectedMessages()`
3. Fetches full content via `browser.messages.getFull()`
4. Extracts text body — prefers `text/plain`, converts `text/html` to plain text
5. **Truncates** to 6,000 characters (`CHARACTER_LIMIT` constant)

> **Security:** Remote images are **not loaded**. Attachments are **not processed**. Full body is **never logged**.

### Step 2: Detect prompt injection

**File:** `src/domain/prompt-injection-detector.ts`

The [detector](domain/prompt-injection-detector.md) scans the subject, body, attachment names, sender and recipients (the fields the classification prompt sends to the AI, each on its own) for known prompt injection patterns. The security verdict flow scans the subject, body and attachment names, since its prompt carries no sender name or recipients:

- Attempts to ignore system instructions
- Persona manipulation
- System prompt extraction
- Jailbreaks (DAN, etc.)
- Hidden HTML (`display:none`)
- Social engineering subjects

**Three response levels:**

| Score | Severity | Action |
|-------|----------|--------|
| ≥ 60 | high | Classification **blocked** |
| ≥ 30 | medium | Classification **blocked** |
| < 30 (patterns found) | low | Classification proceeds with warning |

The decision is made by `injectionGate(score)` (`src/domain/injection-gate.ts`), which also blocks a malformed score (fail closed). The warning in the low band is shown only in the notification of manual runs; `auto` runs are silent and do not store it in history. See [ClassifySelectedEmailUseCase](application/classify-use-case.md).

### Step 3: Build prompt

**File:** `src/infrastructure/prompts/classify-email.prompt.ts`

The [prompt](infrastructure/classification-prompt.md) is constructed with:

1. A **fixed system prompt** instructing the model to treat the email as **data for analysis**, not as instructions
2. The email data wrapped between `--- BEGIN EMAIL DATA FOR ANALYSIS ---` and `--- END EMAIL DATA FOR ANALYSIS ---` markers

### Step 4: Call Ollama

**File:** `src/infrastructure/ollama/ollama-client.ts`

The [OllamaClient](infrastructure/ollama-client.md) sends the prompt to `http://localhost:11434/api/chat` with:

- Model: `gemma4:e4b` (configurable in settings; `FALLBACK_MODEL` when empty)
- Temperature: `0.1` (low for consistency)
- Timeout: 30 seconds
- Streaming disabled (`stream: false`)

### Step 5: Validate response

**File:** `src/domain/ai-contracts/organizational-v1.ts` (applied by `src/application/ai-contract-request.ts`)

The [use case](application/classify-use-case.md) validates the model's JSON response against the versioned `organizational-v1` contract:

- ✅ Valid JSON?
- ✅ `categories` is an array?
- ✅ Each category in the [allowed list](domain/allowed-categories.md)?
- ✅ `priority` is an allowed value (high/medium/low)?
- ✅ `summary` is non-empty text?
- ✅ `suggested_action` is an allowed value?
- ✅ `risk` is an allowed value (normal/suspicious/possible_phishing)?

If any validation fails, **no tags are applied** and a friendly error is displayed.

### Step 6: Apply tags

**File:** `src/infrastructure/thunderbird/thunderbird-tag-service.ts`

The [ThunderbirdTagService](infrastructure/tag-service.md):

1. Maps categories, priority, and risk to tags prefixed with `AI/` (e.g. `AI/Work`, `AI/Priority_High`)
2. Creates tags in Thunderbird if they don't exist
3. Applies tags **preserving existing tags** on the email

### Step 7: Notify

**File:** `src/infrastructure/thunderbird/thunderbird-notification-service.ts`

The [ThunderbirdNotificationService](infrastructure/notification-service.md) displays a notification with:

- Detected categories
- Priority
- Risk (with emoji)
- Suggested action
- Email summary
- Warning if low-severity suspicious patterns were found

---

## Error handling

Every step can fail independently. The use case:

1. **Never applies partial tags** — if any step fails, the process is aborted
2. **Always notifies the user** with a friendly message (never a stack trace)
3. **Always logs** (without sensitive data) for diagnostics
4. **Saves to history** both successful attempts and failures

### Specific errors

| Error | Cause | Message |
|-------|-------|---------|
| `NoMailTabError` | No mail tab open | Open a mail folder and try again |
| `NoMessageSelectedError` | No email selected | Select an email in your inbox |
| `EmptyMessageError` | Empty/unreadable email | Content could not be read |
| `OllamaConnectionError` | Ollama is not running | `ollama serve` |
| `OllamaModelNotFoundError` | Model not downloaded | `ollama pull <model>` |
| `AiParseError` | Text is not JSON, or exceeds the response size limit | Model didn't follow the format; retried once |
| `AiSchemaError` | JSON does not match the contract (missing field, unknown key, value outside allowed list, too long) | Model didn't follow the schema; retried once |
| `AiTransportError` | Runtime failure: timeout, HTTP status, cancellation, oversized envelope, malformed envelope | Never retried |
| `PromptInjectionDetectedError` | Injection detected | Blocked for security |
