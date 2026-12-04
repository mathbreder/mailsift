# Phishing evaluation corpus (MS-22)

A set of **synthetic** email cases used to evaluate the classifier's phishing
signals and to guard them against regressions. This directory holds the
foundation: the case format, the validator, the loader, the regression test,
and a synthetic set of 120 cases. The full target of 370 cases is **not** yet
reached (see "Pending work" below).

## Layout

- `schema.ts` - types, enumerations, and `validateCase(candidate)` returning `{ ok, errors }`.
- `load.ts` - `loadCorpus()` reads every `cases/*.json` file, validates each case, and throws one error listing all problems if any case is invalid.
- `cases/*.json` - JSON arrays grouped by category and batch: `authentication`, `domain`, `url`, `attachment`, `social-engineering`, `correlation`, `privacy`, `legitimate`.
- `corpus.test.ts` - regression assertions over the whole corpus (run with `pnpm test`).

## Case format

```json
{
  "id": "auth-001",
  "language": "en",
  "category": "authentication",
  "split": "calibration",
  "expected": "suspicious",
  "message": {
    "subject": "Action required: confirm your Brand A account",
    "fromAddress": "billing@bank-x.example.net",
    "replyTo": "optional@example.org",
    "authenticationResults": "optional header-style string",
    "htmlBody": "optional",
    "textBody": "optional",
    "links": [{ "text": "Confirm account", "href": "https://verify.bank-x.example.net/confirm" }],
    "attachmentNames": ["optional-file.pdf"]
  }
}
```

| Field | Rule |
| --- | --- |
| `id` | Unique lowercase slug (`a-z`, `0-9`, hyphen). |
| `language` | `en` or `pt-BR`. |
| `category` | One of `authentication`, `domain`, `url`, `attachment`, `social-engineering`, `correlation`, `privacy`, `legitimate`. |
| `split` | `calibration` or `holdout` (see split policy). |
| `expected` | `benign` for `legitimate` cases, `suspicious` for every other category. |
| `message.subject`, `message.fromAddress` | Required. `fromAddress` must be a single email address. |
| `message.replyTo`, `authenticationResults`, `htmlBody`, `textBody`, `links`, `attachmentNames` | Optional. At least one of `htmlBody` or `textBody` must be non-empty. |

Unknown fields are rejected. `links[].href` must be an http(s) URL.

## Synthetic data rules

- Email addresses and URL hosts may only use `example.com`, `example.net`, `example.org` (or their subdomains), or the RFC 5737 documentation IPv4 ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`). The validator enforces this for every string in a case, and the test suite re-checks it with an independent regex.
- No real company, brand, person, mailbox, or copied email content. Brand names appear only as neutral labels such as `Brand A`, `bank-x`, `vendor-q`, or `postal-x`.
- Names are placeholders. Document numbers are described in words, never as real-looking values.

## Split policy

- **Holdout is at least 40%** of all cases. The test suite enforces this.
- Each completed batch adds 2 calibration and 3 holdout cases per category. The current 120-case set has 48 calibration and 72 holdout cases.
- Calibration and holdout must not share an `id` or a normalized subject (lowercase, collapsed whitespace). The test suite enforces this.
- **Holdout cases are not used for tuning.** Thresholds, keyword lists, weights, and prompt wording are adjusted only against calibration cases. Holdout is read once per evaluation run to measure generalization. If a holdout case is inspected to diagnose a miss, it must be moved out of holdout (and replaced with a new holdout case) before any further tuning uses it.
- Language and category balance is maintained within each split as cases are added.

## Test assertions

`corpus.test.ts` asserts that the corpus loads, every case validates, ids are unique, calibration and holdout share no ids or subjects, holdout is at least 40%, every category has at least 3 cases, and no string contains an email address outside the allowed example domains. It also checks that the validator rejects malformed cases.

## Pending work

- Current count: **120 synthetic cases** (per category: 15; per split: 48 calibration, 72 holdout; per language: 72 `en`, 48 `pt-BR`).
- Target: **370 cases**. **250 remain** to be written. These hand-authored cases are a regression corpus seed and do not establish representative coverage or measured classifier performance.
- The count `FOUNDATION_CASE_COUNT` in `corpus.test.ts` must be updated when cases are added.
