# Address Trust

> How address-level trust marks change a security verdict.

**Files:** `src/domain/sender-profile.ts` (`resolveTrustScope`, `applyTrustFlags`), `src/domain/security-signal-detector.ts` (`AddressTrustInput`, `applyAddressTrust`)

---

## Precedence

`resolveTrustScope(address, byAddress, byDomain)` resolves one trust result for the sender address. The first matching rule wins:

1. Address blocked: `blocked`, scope `address`.
2. Address trusted: `trusted`, scope `address`.
3. Domain blocked: `blocked`, scope `domain`. Applies to every address on that domain.
4. Otherwise: not trusted, scope `none`. A domain trusted mark is reported as `domainTrusted` only and never grants trust.

## Effect on signals

Applied by `detectSecuritySignals` only when `addressTrust` is passed in the input:

- **Trusted address:** `applyTrustFlags` removes non-critical signals whose code is in `TRUST_SUPPRESSIBLE_CODES` (`first_contact`, `known_trusted_sender`, both informational). Medium signals such as `unusual_link_domain` and `unusual_attachment_type` are kept on purpose: a trusted sender that suddenly sends an unfamiliar link or attachment type is the compromised-sender pattern, so trust must not hide it. Critical signals are always kept: severity `high` or `critical`, and the codes `auth_dmarc_fail`, `brand_lookalike`, `punycode_domain`.
- **Known trusted sender bonus:** `known_trusted_sender` (the domain-level bonus) is never removed by address trust, so the score for domain trust is unchanged.
- **Blocked address:** `known_blocked_sender` is raised to at least `high`. If the signal is absent it is added with `scoreImpact` 100, the same as a domain block. An existing `critical` signal is kept and never duplicated.
- **Domain-only trust:** a domain trusted mark never changes the scope of a different address on that domain.

## Absent `addressTrust`

Signals and score are computed exactly as before address trust existed. Domain-level marks still come from the sender profile (`userMarkedTrusted` and `userMarkedBlocked`).

## Malformed input

An empty, non-string, or malformed sender address (no `local@domain` shape) resolves to no marks. It never throws and produces the same result as no address marks.

## Data flow

`AnalyzeEmailSecurityUseCase` reads `senderProfileRepo.getTrustIndexes()` and passes `{ senderAddress: email.sender, byAddress, byDomain }` as `addressTrust`. Address marks are stored under the `sender_address_trust` storage key. Only the address and its flags are stored, never message content.
