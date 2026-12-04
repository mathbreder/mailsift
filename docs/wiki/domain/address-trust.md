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

## Como definir

Context menu on a message in the message list (`src/addon/background.ts`):

- **Marcar endereço como confiável** and **Bloquear endereço** read the sender address (`getSenderAddress`) and call `runAddressTrustAction` (`src/application/address-trust-actions.ts`). Only that address changes. Domain marks are not touched, and no re-analysis runs.
- **Desfazer marca de endereço** calls `runAddressTrustUndo`. It restores the mark state the last action replaced, if that action is at most 5 minutes old (`ADDRESS_TRUST_UNDO_WINDOW_MS`). Otherwise it reports that the undo expired and leaves the current mark unchanged.
- Undo keeps one level. The single record is stored under `sender_address_trust_last` (`address`, `previous`, `timestamp`) and is cleared after an undo.
- Malformed senders are rejected with a Result failure before any storage write.
- The history table shows "Endereço: confiável" or "Endereço: bloqueado" for a row whose sender address has a mark. The mark is read with `senderProfileRepo.getTrustIndexes()` and stored history records are not changed.

## Data flow

`AnalyzeEmailSecurityUseCase` reads `senderProfileRepo.getTrustIndexes()` and passes `{ senderAddress: email.sender, byAddress, byDomain }` as `addressTrust`. Address marks are stored under the `sender_address_trust` storage key. Only the address and its flags are stored, never message content.
