# Brand Impersonation

`src/domain/brand/` compares one hostname with a list of protected brands. It looks for typosquats (edit distance), Unicode homoglyphs, accent and digit substitutions, the `rn`/`m` visual swap, brand names inside hyphenated labels, mixed-script labels, brand names in the wrong position, and swapped TLDs. The module is pure: no network, no DNS, no Thunderbird API, and no Node built-ins. It is the domain layer only. Nothing in the extension calls it yet.

Similarity is a signal, not proof. A `suspicious` result means "review recommended". It is never a verdict that a sender is malicious.

## Entry points

- `compileBrandReference(brands, lookup, options?)` validates an untrusted list of protected brands and returns an indexed, read-only `BrandReference`.
- `assessBrandImpersonation(hostname, reference, lookup)` assesses one hostname. It accepts any value and never throws.
- `lookup` is a `PublicSuffixLookup` (see `src/domain/domain/public-suffix.ts`). Callers pass the infrastructure PSL port, as `normalize-domain.ts` already does.

The brand input shape is `{ id, keyword, realDomains }`, the same as the `brands` catalog entries under `catalogs/`. A validated catalog can be passed in directly.

## Statuses

| Status | Meaning | Alert? |
| --- | --- | --- |
| `suspicious` | At least one medium or high confidence signal. | Only as a review prompt. |
| `weak_signal` | Only low confidence signals, such as an isolated Punycode label. | No. |
| `unrelated` | Evaluated, no similarity found. This is a negative result. | No. |
| `authorized` | The host is an authorized domain or a subdomain of one. No signals are produced. | No. |
| `not_evaluated` | The input could not be assessed (see reasons below). | No. Not a negative. |

`not_evaluated` is deliberately separate from `unrelated`. Empty, malformed, IP, and single-label input must never be reported as "checked and clean".

Reasons for `not_evaluated`: `empty_input`, `malformed_hostname`, `too_long` (over 253 characters), `malformed_label` (empty, over 63 characters, leading or trailing hyphen, or characters outside `a-z0-9-` after Punycode conversion), `ip_literal`, and `no_registrable_domain` (single label or bare public suffix).

## Signals

| Code | Confidence | Rule |
| --- | --- | --- |
| `homoglyph` | high | A label with characters from the confusable table folds to a keyword, and the label is not equal to it. |
| `mixed_script` | medium | A label mixes Latin letters with Cyrillic or Greek letters. Registries do not allow this in ordinary use. |
| `brand_token` | medium | A label equals a keyword, in the registrable position or in a subdomain of a domain that is not authorized. |
| `brand_compound` | medium | A hyphen-separated part of a label equals a keyword (for example `brand-secure`). Other similarity rules apply to each part too. |
| `multichar_substitution` | medium | A label equals a keyword after replacing `rn` with `m` (for example `arnazon` for `amazon`). |
| `typosquat` | medium | A label (or hyphen part) is within the edit distance of a keyword: 1 for keywords of 4 to 7 characters, 2 for 8 or more. Optimal string alignment, so an adjacent transposition counts as 1. Keywords under 4 characters never use edit distance. |
| `accent_variant` | medium | A label equals a keyword after removing diacritics. |
| `digit_substitution` | medium | A label equals a keyword after mapping `0`→`o`, `1`→`l`, `3`→`e`, `5`→`s`. |
| `tld_swap` | medium | The second-level label equals the second-level label of a protected domain, but the registrable domain is different (same name, different suffix). Protected labels shorter than 3 characters are not used for this rule. |
| `punycode_label` | low | A label is in Punycode (`xn--`). Never raises the status above `weak_signal` by itself. |

Labels are checked in this order, and the first matching rule for a keyword wins: exact, homoglyph, accent, digit, `rn`/`m`, typosquat. Hyphen parts follow the same order, except that an exact part match is reported as `brand_compound` instead of `brand_token`.

The thresholds are named constants in `assess-brand-impersonation.ts`, with the reasons in their JSDoc:

- `MIN_FUZZY_KEYWORD_LENGTH = 4`: shorter keywords never use edit distance.
- `SHORT_KEYWORD_MAX_LENGTH = 7`, `MAX_EDIT_DISTANCE_SHORT_KEYWORD = 1`, `MAX_EDIT_DISTANCE_LONG_KEYWORD = 2`.

`position` is `registrable` (the label just left of the public suffix) or `subdomain`. Position is reported for explanation; it does not change the confidence of `typosquat` or `brand_token`.

The overall confidence is the highest signal confidence. A status is `suspicious` when that is medium or high, and `weak_signal` when it is only low.

## Authorized domains

Each protected brand lists its own `realDomains`. A host equal to one of them, or a subdomain of one of them, has status `authorized` and no signals. Extra allowlisted domains can be passed with `extraAuthorizedDomains`; they have no brand owner. Authorization is checked before any similarity rule, so a legitimate domain that looks like a brand is not flagged once it is listed.

Authorization is by hostname suffix, not by registrable domain. `brand.example.test` authorizes `shop.brand.example.test`, but it does not authorize `brand.example.test.evil.test`.

## Limitations (approximation, not UTS #39)

- There is no UTS #39 library in this worktree and no dependency was added. `skeleton.ts` implements a small subset of the confusables data (Cyrillic, Greek, dotless i, small roman numeral fifty, and a few Latin look-alikes). It is not the full table, and the full skeleton algorithm is not implemented.
- Only `rn` → `m` is folded among multi-character confusables. `vv` → `w` is not folded.
- Hyphen parts are compared one at a time. A brand split across a hyphen (`bra-nd`) is not matched, and `brand_compound` also fires on legitimate third-party names such as `brand-analytics`. It is medium confidence, the same as `brand_token`, so a review prompt is possible for such domains until they are listed as authorized.
- Mixed-script detection covers only Latin with Cyrillic or Greek. Other scripts are not classified.
- Hyphen parts are matched separately. A brand written as several words without hyphens (`my brand`) is not a DNS label and is not matched.
- Edit distance can match legitimate names that are close to a keyword. For example, a company whose name is one edit away from a brand keyword will be `suspicious` until its domain is listed as authorized or as an extra allowlist entry. Coverage of this false positive is a product decision.
- The protected list is a user decision. The seed entries in `catalogs/brands.json` are `unverified-seed` and were copied from repository code. They are not verified against any upstream source, and this module does not validate their content.
- Public suffix boundaries come from the PSL port passed by the caller. Unknown suffixes fall back to the default rule of the port.
- Punycode decoding comes from `normalize-domain.ts`. Labels that fail to decode keep their `xn--` form and match nothing.

## Privacy and offline guarantees

- No function in `src/domain/brand/` performs network, DNS, or storage access. Tests enforce this with a stubbed `fetch` and `XMLHttpRequest`, and a static scan of the module sources.
- Results contain only status, reason, authorized brand id, confidence, signal codes, brand ids, and positions. They never contain the hostname or any part of it, and they never contain email content.
- Validation errors from `compileBrandReference` name the field path only. They never echo domain names.
- Tests use fictional brand keywords and `.test` real-domains. Imitation fixtures use `example.net`, `example.org` and `example.com`, which are not registered brand domains.

## Migration and integration

1. Validate the catalog with `loadCatalog('brands', json)` from `src/domain/catalogs/loader.ts`. This returns a frozen document.
2. Call `compileBrandReference(document.entries, lookupPublicSuffix)` (or a PSL lookup supplied by the application layer). Add `extraAuthorizedDomains` for user allowlist entries.
3. Call `assessBrandImpersonation(hostname, reference, lookup)` for each sender or link hostname. Only the application layer should decide how a `suspicious` result affects tags, notifications, or the risk score.

The existing `security-signal-detector.ts` and the `brands` catalog are unchanged. The `brand_lookalike` check in `security-signal-detector.ts` is the only live brand rule, and it still covers exact keyword labels only. Adopting this module, and deciding which brands are protected and which domains are authorized, is a separate step owned by the user. Until then, this module has no effect on classification.
