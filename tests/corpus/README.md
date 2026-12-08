# Phishing evaluation corpus (MS-22)

A set of **synthetic** email cases used to evaluate the classifier's phishing
signals and to guard them against regressions. This directory holds the
case format, the validator, the loader, the regression test, and a synthetic
set of **370 cases** (the issue target). The corpus is a regression and
evaluation seed, not a representative sample (see "Limitations").

## Layout

- `schema.ts` - types, enumerations, and `validateCase(candidate)` returning `{ ok, errors }`.
- `load.ts` - `loadCorpus()` reads every `cases/*.json` file, validates each case, and throws one error listing all problems if any case is invalid.
- `cases/*.json` - JSON arrays grouped by category and batch: `authentication`, `domain`, `url`, `attachment`, `social-engineering`, `correlation`, `privacy`, `legitimate`.
- `corpus.test.ts` - regression assertions over the whole corpus (run with `pnpm test`).
- `pnpm corpus:prepare-review` - writes an ignored, local-only blind packet for the 120 legacy, 17 disputed and 1 supplemental family-review case. Distribute only `blind-packet.json` first; the sibling adjudication keys contain prior labels and family metadata.

## Case format

```json
{
  "id": "auth-001",
  "language": "en",
  "category": "authentication",
  "split": "calibration",
  "expected": "suspicious",
  "family": "auth-fail-en",
  "provenance": { "origin": "synthetic", "reviewStatus": "agent-authored", "guideVersion": "1.0" },
  "groundTruth": { "nature": "phishing", "rationale": "Written justification by the fixture author." },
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
| `expected` | `benign` for `legitimate` cases, `suspicious` for every other category, or `indeterminate` (only with indeterminate ground truth). |
| `family` | Optional slug of the message family/template. All cases of a family share one split. Legacy cases use `legacy-<id>`. |
| `provenance` | Optional. `origin` is always `synthetic`; `reviewStatus` is one of `agent-authored`, `agent-reviewed`, `human-reviewed`, `disputed` or `rejected`; `annotatedBy` is `agent` or `human` (the annotation author, kept apart from the review state); `guideVersion` is the annotation guide version (`1.0`). `human-reviewed` requires `annotatedBy: human`, and `agent-reviewed` requires `annotatedBy: agent`. |
| `groundTruth` | Optional. `nature` (`legitimate`, `phishing`, `fraud`, `spam`, `indeterminate`) plus a written `rationale`. Established by the fixture author, never from detector output. |
| `policyExpectation` | Optional and **not populated**: expected policy action (`proceed`, `warn`, `block`, `manual-review`) with `policyVersion`. Reserved for #25; kept separate from ground truth. |
| `message.subject`, `message.fromAddress` | Required. `fromAddress` must be a single email address. |
| `message.replyTo`, `authenticationResults`, `htmlBody`, `textBody`, `links`, `attachmentNames` | Optional. At least one of `htmlBody` or `textBody` must be non-empty. |

Unknown fields are rejected. `links[].href` must be an http(s) URL.

## Synthetic data rules

- Email addresses and URL hosts may only use `example.com`, `example.net`, `example.org` (or their subdomains), or the RFC 5737 documentation IPv4 ranges (`192.0.2.0/24`, `198.51.100.0/24`, `203.0.113.0/24`). The validator enforces this for every string in a case, and the test suite re-checks it with an independent regex.
- No real company, brand, person, mailbox, or copied email content. Brand names appear only as neutral labels such as `Brand A`, `bank-x`, `vendor-q`, or `postal-x`.
- Names are placeholders. Document numbers are described in words, never as real-looking values.

## Split policy

- **Holdout is at least 40%** of all cases. The test suite enforces this (currently 57%).
- Splits are assigned **per family** (`family` field): every case of a family lives in one split, so templates cannot leak from calibration into holdout. The test suite enforces this, and also forbids a repeated message body across different families.
- Calibration and holdout must not share an `id` or a normalized subject (lowercase, collapsed whitespace). The test suite enforces this.
- **Holdout cases are not used for tuning.** Thresholds, keyword lists, weights, and prompt wording are adjusted only against calibration cases. If a holdout case is inspected to diagnose a miss, it must be moved out of holdout (and replaced) before any further tuning uses it.
- The 120 legacy cases were written before families existed and use `legacy-<id>` except `auth-005`, provisionally grouped with `auth-019` in calibration to quarantine their text-similar pair from cross-split evaluation. Human review of that relationship is still pending.

## Annotation protocol (guide version 1.0)

- Ground truth is the nature of the message as judged by the fixture author with a written rationale, **without** running the detector or any model. Policy behaviour is a separate, currently empty field.
- Cases that need human judgement use `indeterminate` and `disputed` until adjudicated; they carry no benign/suspicious label and must be excluded from scoring.
- Educational quotations of phishing wording (`leg-*` training cases) are legitimate by ground truth even though current policy may flag them.
- Validation by agent: all 250 new cases were authored by an AI agent and checked only structurally (schema, synthetic domains, uniqueness, split integrity). Validation by human: **pending for every case**; no second independent review and no adjudication has happened. The 120 legacy cases have no `groundTruth` and are `agent-authored`.

## Counts (verified by `loadCorpus()`: 370 cases, 197 families)

| Category | Total | Calibration | Holdout |
| --- | --- | --- | --- |
| authentication | 45 | 20 | 25 |
| domain | 45 | 21 | 24 |
| url | 45 | 19 | 26 |
| attachment | 43 | 19 | 24 |
| social-engineering | 43 | 16 | 27 |
| correlation | 43 | 16 | 27 |
| privacy | 43 | 19 | 24 |
| legitimate | 63 | 29 | 34 |
| **Total** | **370** | **159** | **211** |

By language: `en` 224, `pt-BR` 146. Per category, language and split the exact breakdown is derived from `loadCorpus()`. By ground truth (new 250 only): phishing 174, fraud 22, spam 3, legitimate 48, indeterminate 3; legacy 120 are unannotated. Expected family overall: suspicious 304, benign 63, indeterminate 3.

Coverage themes among the new cases: failing and misaligned authentication, forged or claimed authentication, lookalike/punycode/subdomain-chain domains, deceptive URLs (IP, userinfo, redirectors, hidden HTML, QR), risky attachments, BEC/gift-card/support scams, classifier-directed prompt injection (visible, hidden HTML, role-play, PT-BR), thread hijack and multi-signal correlation, credential/OTP/ID/seed-phrase solicitation, and hard legitimate negatives (marketing with urgency, forwards, security notices, OTP delivery, password reset, training quotations, DMARC discussion).

## Limitations

- Synthetic and hand/agent-written: not representative of real mail distributions, and variants inside a family are close paraphrases. Do not report metrics from this corpus as real-world performance.
- Unicode confusables are covered only by punycode labels and character swaps because the schema restricts addresses to ASCII example domains; Thunderbird-specific structure (headers beyond `authenticationResults`, MIME, remote images) is approximated by the existing fields.
- Binary classification (`benign`/`suspicious`) is coarse; the 3 indeterminate cases are a placeholder for the harder, ambiguous share of real traffic.
- The legacy 120 cases lack independent rationales. The category enum was not changed, so injection and hidden-HTML cases live under `social-engineering` and `url`.

## Test assertions

`corpus.test.ts` asserts the exact case count, schema validity, unique ids, no shared ids/subjects across splits, holdout of at least 40%, at least 3 cases per category, example-domain-only addresses, provenance and family on every case, one split per family, no repeated bodies across families, rationale and pending-review rules for annotated and indeterminate cases, and that no policy expectation is set. It also checks that the validator rejects malformed cases.

## Maintaining the count

`CORPUS_CASE_COUNT` in `corpus.test.ts` must be updated when cases are added.

## Provisional state and agent review (2026-12)

This section supersedes the earlier "validation by agent" wording. Nothing here is human validation.

**Review states** (`provenance.reviewStatus`): `agent-authored` (produced by an agent, not reviewed), `agent-reviewed` (blind review by two independent reviewer agents, and the generator agreed on nature), `human-reviewed` (requires `annotatedBy: human`; none yet), `disputed` (unresolved divergence or indeterminate ground truth, awaiting human judgement), `rejected`. `provenance.annotatedBy` records who annotated (`agent` or `human`), separately from the state.

**Counts (370 cases, 197 families):**

| State | Cases | Notes |
|---|---|---|
| agent-authored | 120 | Legacy cases; no `groundTruth`; one provisional family grouping with `auth-019`. Not reviewed. |
| agent-reviewed | 233 | New cases, blind review, both reviewers and generator agree, not indeterminate. |
| disputed | 17 | 6 reviewer-vs-reviewer divergences, 8 reviewers-vs-generator divergences, 3 indeterminate. |
| human-reviewed | 0 | None. |

**Blind review method:** two reviewers received only the message (subject, addresses, headers, bodies, links, attachment names) under opaque, shuffled references. They received no labels, families, categories, splits, detector output, scores or generator rationales. The integrator compared the annotations, marked divergences as `disputed` and kept them out of official metrics.

**Agreement (reviewer A vs B, 250 cases):** nature 98.8%, injection 98.4%, both agree on 244 cases. Agreement with the generator (diagnostic only, not used to set labels): 239 of 250 for both reviewers.

**Limitations:**
- Both reviewers are the same model family, so their agreement is not independent evidence. It does not replace human review.
- The corpus is synthetic. Variants inside a family are close paraphrases. It does not measure real-world performance.
- Similarity was checked with token Jaccard, not semantic embeddings. All pairs at 0.5 or more are kept in one split. The `auth-019` / `auth-005` pair (0.529) is provisionally grouped in calibration and awaits human review of the family relationship; this is not human validation.
- The 120 legacy cases carry no ground truth, so they cannot be scored. They are exploratory only.

**Eligibility for official metrics** (`isOfficialMetricEligible`): ground truth present, nature not `indeterminate`, and state `human-reviewed` only. Agent-reviewed cases are provisional: they support exploratory analysis and never definitive evidence of efficacy, and must not justify automatic threshold changes. Currently **0 cases are official**, because no human has reviewed any label. Metrics must be reported per message and per family, so large families do not dominate.

**Sets:** development and regression use all cases; calibration and holdout are the two `split` values (kept family-disjoint). Provisional results on any set must be labelled as provisional and must not justify automatic threshold changes.

**Review record:** `tests/corpus/reviews/agent-review-2026-12.json` stores both reviewers' annotations, the generator label, the resulting state and the reason for each new case.
