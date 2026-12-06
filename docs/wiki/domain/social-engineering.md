# Social Engineering Signals

> Bilingual (PT-BR / EN) lexical detector for credential requests, threats, urgency, secrecy, authority claims and risky actions. It produces signals, not verdicts.

**Files:** `src/domain/social-engineering/detector.ts` (`detectSocialEngineering`), `src/domain/social-engineering/patterns.ts` (pattern catalog and cue lists), `src/domain/social-engineering/normalize.ts` (`normalizeForMatching`), `src/domain/social-engineering/index.ts` (public exports). Reuses `src/domain/urls/plain-text-urls.ts` (`extractPlainTextUrls`) unchanged.

---

## Core rule

Language patterns are **signals**, not a verdict. Two consequences follow:

- Educational text, quotations and negations (for example, "nunca peça sua senha") must not raise a signal. They are reported as `suppressed`, with a reason, and do not count toward the level.
- `no_signal` means **no configured pattern produced a direct signal**. It is **not** proof that the message is safe. The output never uses words like "safe" or "clean".

The module is pure: no I/O, no network, no logging. Its result contains pattern ids, groups, weights and counts, never the input text.

## Interface

```typescript
detectSocialEngineering({ subject?: string; body?: string; linkCount?: number }): SocialEngineeringResult
```

| Field | Meaning |
|---|---|
| `status` | `signal` when at least one direct signal exists, otherwise `no_signal`. |
| `level` | `none`, `low`, `medium` or `high`. `none` exactly when `status` is `no_signal`. |
| `score` | 0 to 100. Strongest weight per group, summed across groups, plus link correlations, capped at 100. |
| `signals` | Direct matches: `patternId`, `group`, `language` (`pt` or `en`), `weight`. |
| `suppressed` | Matches discarded by context: `patternId`, `group`, `reason` (`quoted_reply`, `quoted`, `educational`, `negated`). |
| `correlations` | `credential_request_with_link` (+20) or `pressure_with_link` (+10). |
| `linkCount` | Caller-supplied `linkCount` plus the number of http/https URLs found in the text. |
| `truncated` | True when `subject` or `body` exceeded the input limit. |

## Input handling

- Each of `subject` and `body` is cut to **6,000 characters** (`MAX_SOCIAL_ENGINEERING_TEXT_CHARS`), aligned with the body limit of the classification pipeline. The text after the cut is not inspected, and `truncated` is set.
- Missing, non-string, empty or control-character input is treated as empty text. The function does not throw on any input shape.
- Control characters become spaces. Zero-width and soft-hyphen characters are removed, so they cannot split a phrase. Typographic apostrophes become ASCII.
- URLs found in the text are **masked** before lexical matching. Words inside a URL (for example, a path segment) never produce a signal. The URLs are only counted.
- `linkCount` is trusted only as a number. The caller decides what it counts (for example, `<a href>` values). Links are never opened, resolved or fetched.

## Rules, in evaluation order

For each pattern match, the first rule that applies decides the disposition:

1. **quoted_reply**: the line starts with `>` (a quoted reply).
2. **quoted**: an odd number of quotation marks (`"`, `“`, `”`, `«`, `»`, `` ` ``) precedes the match on its line.
3. **educational**: the sentence containing the match has an educational cue (see below).
4. **negated**: a negation word (`nunca`, `não`, `jamais`, `nem`, `never`, `not`, `don't`, ...) appears within the **5 words** before the match, in the same sentence, with no contrast word (`mas`, `porém`, `but`, `however`, ...) between them.

Matches that pass all four rules are **direct signals**.

Levels, applied to the direct signals:

| Level | Condition |
|---|---|
| `none` | No direct signal. |
| `high` | `score >= 60` **and** signals from at least two groups. |
| `medium` | `score >= 30`. |
| `low` | Any other direct signal. |

A single group can never reach `high` on its own, because each group contributes only its strongest weight. Suppressed matches never contribute to the score or the level.

## Groups and patterns

Ids are `<language>.<group>.<name>`. Weights are the per-pattern contribution (the group keeps the strongest one). Each group has PT-BR and EN patterns.

| Group | Pattern id | Weight | Example shape (synthetic) |
|---|---|---|---|
| credential_request | `pt.credential.request_verb_noun` | 30 | request verb, then within a clause, `senha`, `pin`, `codigo`, `token`, `otp`, `cvv`, `credenciais`, `login`, `usuario` |
| credential_request | `en.credential.request_verb_noun` | 30 | request verb, then within a clause, `password`, `passcode`, `pin`, `otp`, `token`, `credentials`, `cvv`, `code`, `login details` |
| credential_request | `pt.credential.code_noun_phrase` | 10 | `codigo de verificacao`, `token de acesso` (noun phrase, no verb) |
| credential_request | `en.credential.code_noun_phrase` | 10 | `verification code`, `security pin` |
| credential_request | `pt.credential.sensitive_data_request` | 20 | request verb, then within a clause, `dados bancarios`, `dados sensiveis`, `dados do cartao`, `numero do cartao`, `conta bancaria` |
| credential_request | `en.credential.sensitive_data_request` | 20 | request verb, then within a clause, `bank details`, `banking details`, `bank account`, `account number`, `card number`, `routing number`, `social security number`, `sensitive information` |
| threat | `pt.threat.account_restricted` | 25 | `sua conta sera bloqueada` (account/access/card + future or past state) |
| threat | `en.threat.account_restricted` | 25 | `your account will be suspended` |
| threat | `pt.threat.account_will_be` | 25 | `a conta sera suspensa` (future state, no possessive; `sua conta sera` is left to `account_restricted`) |
| threat | `en.threat.account_will_be` | 25 | `the account will be locked` (future state, no `your`/`my`; `your account will be` is left to `account_restricted`) |
| threat | `pt.threat.legal_consequence` | 25 | `voce sera processado` |
| threat | `pt.threat.legal_action` | 20 | `medidas legais`, `acao judicial` |
| threat | `en.threat.legal_action` | 20 | `legal action`, `lawsuit`, `you will be charged` |
| urgency | `pt.urgency.urgent_term` | 10 | `urgente`, `imediatamente`, `ultima chance` |
| urgency | `en.urgency.urgent_term` | 10 | `urgent`, `act now`, `last chance` |
| urgency | `pt.urgency.deadline` | 15 | `em 24 horas`, `ate hoje` |
| urgency | `en.urgency.deadline` | 15 | `within 24 hours`, `expires today` |
| secrecy | `pt.secrecy.do_not_tell` | 20 | `nao conte a ninguem`, `sem avisar o banco` |
| secrecy | `en.secrecy.do_not_tell` | 20 | `don't tell anyone`, `without telling your bank` |
| secrecy | `pt.secrecy.keep_confidential` | 20 | `mantenha em sigilo` |
| secrecy | `en.secrecy.keep_confidential` | 20 | `keep this between us`, `keep this secret` |
| secrecy | `pt.secrecy.is_confidential` | 10 | `isso e confidencial` |
| authority | `pt.authority.self_role` | 15 | `sou o gerente` |
| authority | `en.authority.self_role` | 15 | `this is the IT support team` |
| authority | `pt.authority.institution_action` | 15 | `o banco detectou`, `receita federal solicita` |
| authority | `en.authority.institution_action` | 15 | `the bank has detected` |
| authority | `pt.authority.on_behalf` | 15 | `em nome do banco` |
| authority | `en.authority.on_behalf` | 15 | `on behalf of the bank` |
| authority | `pt.authority.security_team_reference` | 10 | `equipe de seguranca`, `departamento de ti` (bare reference, weak) |
| authority | `en.authority.it_team_reference` | 10 | `IT department`, `security team`, `fraud department` (bare reference, weak; `IT team` and `IT support` are not matched) |
| risky_action | `pt.risky.click_link` | 10 | `clique aqui` |
| risky_action | `en.risky.click_link` | 10 | `click here`, `follow the link` |
| risky_action | `pt.risky.run_file` | 15 | `baixe o anexo`, `habilite macros` |
| risky_action | `en.risky.run_file` | 15 | `download the attachment`, `enable macros` |
| risky_action | `pt.risky.transfer_money` | 15 | `faca um pix`, `transfira o valor` |
| risky_action | `en.risky.transfer_money` | 15 | `transfer the money`, `send gift cards` |

Patterns are matched against normalized text (lowercase, no accents), so the catalog is written without accents. The full list lives in `patterns.ts`, and that file is the source of truth.

### Link correlation

- `credential_request_with_link` (+20): a direct credential request and at least one link.
- `pressure_with_link` (+10): a direct threat, urgency, secrecy or authority signal and at least one link.

Risky-action signals are not correlated on their own, because a link is expected when the message asks the reader to click.

### Educational cues

A sentence with one of these cues suppresses matches inside it: `exemplo`, `example`, `phishing`, `conscientizacao`, `awareness`, `treinamento`, `training`, `simulacao`, `simulation`, `educativo`, `educational`, `costumam`, `geralmente pedem`, `usually ask`, `often ask`, `como identificar`, `how to spot`, `sinais de alerta`, `red flags`.

Words such as `fraude` and `golpe` are deliberately **not** cues. Real scam messages use them to create alarm, so treating them as educational would hide real signals.

Domain names (for example, `example.org`) are blanked, keeping their length, before the educational check. Without this, a cue word inside a documentation domain would suppress a real request in the same sentence.

### Verdict integration

The result is supporting evidence, not a verdict. Today it reaches the verdict in one place: `detectSecuritySignals` in `src/domain/security-signal-detector.ts` reads `credentialEvidence` (a `credential_request` signal). That flag only matters together with an impersonation signal (brand, Unicode or link text), through `composeCredentialImpersonation` in `src/domain/security-evidence/correlation.ts`. Language alone therefore never produces `credential_impersonation`.

`trusted` still needs the user's explicit mark. `constrainClassification` in `src/domain/security-signal-detector.ts` downgrades `trusted` without `known_trusted_sender`. Tests in `tests/domain/social-engineering/bilingual-coverage.test.ts` check this for language-only messages.

## Limitations

- **Fixed patterns, no model.** Detection is a list of regular expressions. It has no understanding of meaning, intent or context beyond the rules above. Phrasing outside the list is invisible, and that is reported as `no_signal`, not as absence of threat.
- **Lexical negation window.** Negation is checked over 5 words in the same sentence, with contrast words as boundaries. A distant or unusual negation can be missed, and a negation that does not govern the request can suppress it.
- **Educational cues are broad.** Any educational word in the same sentence suppresses a match, including a message that uses "for example" to disguise a request. This is an accepted trade-off to keep educational text quiet.
- **Legitimate messages match.** One-time codes from real services ("enter the code we sent") match the credential group, and so do bank or tax-office notices that the message itself announces. Expect `medium` or `low` on legitimate 2FA and account emails. A signal is a prompt to check, not a classification.
- **Language coverage is PT-BR and EN only.** Other languages and slang produce `no_signal`.
- **Not detected (examples).** Requests phrased outside the catalog ("me mande o numero do seu CPF"), request verbs with more than 40 characters between verb and noun, requests in the subject line that do not match a pattern, content of attachments and images, and destination of links (never opened or fetched). Homoglyph or spelling tricks that change the letters are not normalized.
- **Known false positives in legitimate mail.** `pt.urgency.deadline` matches "em 24 horas" in routine text ("responde em 24 horas uteis"). `pt.authority.security_team_reference` and `en.authority.it_team_reference` are weak references that also appear in IT notices. The `sensitive_data_request` patterns match bank or card notices that ask the user to update data ("atualize seus dados bancarios no app"). These produce `low` or `medium` and must be read as prompts, not verdicts.
- **Language-only score in the existing detector.** `CONTENT_PATTERNS` in `src/domain/security-signal-detector.ts` (existing before this module) can add score for language-only phrases, for example 30 for "Confirme sua senha" and 20 for "Your account will be locked". Those patterns are not removed here. The new module does not add score to the verdict by itself. Keeping the language-only score below `ESCALATION_SCORE_FLOOR` is not guaranteed and is part of the policy work in issue #17 (MS-16) and issue #35 (MS-21b).
- **Quote detection is per line.** A quotation mark that opens on one line and closes on another is not tracked across lines.
- **Links are only counted.** The module never checks where a link goes. Destination analysis belongs to the URL risk layer, not to this module.
- **Input is capped.** Text beyond 6,000 characters per field is not inspected. The `truncated` flag reports this.
- **Not a verdict.** The level is one input to the security verdict. It must not trigger automatic actions on its own. The policy for that is tracked in issue #17 (MS-16) and issue #35 (MS-21b).

## Privacy and offline invariants

- No network calls. The module imports no HTTP client, and the offline invariant test (`tests/invariants/offline-invariant.test.ts`) keeps `src/` free of `fetch(` outside the allowlist.
- The result never contains input text. Tests assert that serialized output omits sample phrases.
- Test examples are synthetic and generic. No real messages, addresses or full URLs are in tests or documentation.

## Migration

- **Consumer.** The module is called only from `detectSecuritySignals` in `src/domain/security-signal-detector.ts`, and only its `credential_request` group is used (as `credentialEvidence`). The use case, the background script and the popup do not call it directly. The result is not shown to the user.
- **This change adds patterns only.** Six patterns were added (see the tables above). The wiring in `security-signal-detector.ts` is unchanged.
- **Overlap with existing detection.** `CONTENT_PATTERNS` in `src/domain/security-signal-detector.ts` and the patterns in `src/domain/prompt-injection-detector.ts` remain in use and unchanged. The new catalog is broader and covers the six groups in both languages, so some matches will overlap. Do not remove the old patterns until the new result is wired into the verdict and compared on the same inputs.
- **Planned integration.** When the result feeds the security verdict, it should enter as evidence, so the AI layer can explain signals but never invent them. Changes to the verdict or to the automatic actions belong to the policy work in issues #17 and #35.
- **Adding a pattern.** Add an entry to `SOCIAL_ENGINEERING_PATTERNS` with a unique id, both PT-BR and EN coverage for its group, and a positive and a negative test. Keep bounded quantifiers only, so matching cost stays linear.
- **Changing weights or thresholds** (`SOCIAL_ENGINEERING_MEDIUM_SCORE`, `SOCIAL_ENGINEERING_HIGH_SCORE`, correlation weights) changes levels across the product. Update this document and the tests together.
