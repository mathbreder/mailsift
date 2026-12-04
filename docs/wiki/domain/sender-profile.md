# Sender Profile

`SenderProfile` keeps a small local behavioral baseline for each sender domain. The deterministic security analysis reads this profile to compare later messages with the domain's earlier, non-suspicious activity. The profile is updated only after a successful security verdict and tag application.

## When an observation is recorded

`AnalyzeEmailSecurityUseCase` builds a `SenderObservation` and passes it to `senderProfileRepo.upsert`. It includes the deterministic risk score and signals, the sender domain, a display name, link domains, attachment extensions, and the RFC `Message-ID` from `EmailMessage.headerMessageId`.

The baseline accepts an observation only when both conditions hold:

- Its deterministic `riskScore` is strictly below `ESCALATION_SCORE_FLOOR` (currently 20).
- It contains no critical signal. High or critical severities and the critical evidence codes are rejected, even when the score is below the floor.

Malformed evidence also fails closed. Suspicious observations do not create a new profile or update an existing one.

## Reanalysis deduplication

Each profile remembers up to 50 distinct recent message IDs. If an ID is already present for that profile, the repository leaves the profile unchanged: message count, average score, last observation timestamp, display names, link domains, and attachment extensions do not change.

The list is bounded to the most recent 50 IDs; adding a newer ID drops the oldest one. Reanalysis of an ID after it has aged out can be recorded again. Deduplication is per sender-domain profile, not a global message index. If a message has no non-empty `headerMessageId`, the baseline cannot deduplicate it.

Profiles written before this behavior may not have `recordedMessageIds`. That field is optional, so those profiles remain readable without a migration pass. When a later qualifying observation is recorded, the profile starts accumulating IDs from that point forward; older observations cannot be reconstructed.

## Local data and privacy

The `sender_profiles` storage entry contains bounded metadata: sender domain, up to 10 display names, up to 10 link domains, up to 10 attachment extensions, message count, average risk score, first/last timestamps, domain trust flags, and up to 50 recent message IDs. It does not contain message bodies, prompts, full sender email addresses, or complete URLs.

Address-level trust is stored separately under `sender_address_trust`. That map uses the normalized full address as its key and stores only trusted/blocked flags and an update timestamp. It does not store message bodies or URLs. Both stores use Thunderbird's local `browser.storage.local`; this data is not sent to an external service by the sender-profile repository.

## Limits and storage behavior

The repository retains at most 500 sender profiles and at most 500 address-level trust entries. Profile metadata lists are capped at 10 values each, and the deduplication list is capped at 50 IDs. Repository reads and writes are best-effort; failures are caught so sender memory does not stop message analysis. Storage updates are not documented as atomic or serialized across concurrent analyses.

The code and automated tests cover the update and migration-compatible behavior. A live smoke test with real messages in Thunderbird, including Integrated mode, is still required.
