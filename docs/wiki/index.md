# Mailsift — Wiki

> Classify your emails with local AI via **Ollama**, without sending data to external services.

---

## Navigation

### Overview

- [Architecture](architecture.md) — Clean Architecture layers and principles
- [Classification Flow](classification-flow.md) — end-to-end step-by-step flow
- [Security Overview](security-overview.md) — security concerns, privacy, and protection

### Domain Layer

- [EmailMessage](domain/email-message.md) — email entity
- [EmailClassification](domain/email-classification.md) — classification result
- [AllowedCategories](domain/allowed-categories.md) — allowed values for validation
- [PromptInjectionDetector](domain/prompt-injection-detector.md) — injection detection
- [AddressTrust](domain/address-trust.md) — address-level trust precedence in security verdicts
- [AuthenticationEvidence](domain/authentication-evidence.md) — trusted SPF/DKIM/DMARC evidence, unknown vs. not detected, alignment and forwarding
- [SenderProfile](domain/sender-profile.md) - bounded sender reputation baseline, deduplication, and storage limits
- [SocialEngineeringSignals](domain/social-engineering.md) — bilingual lexical signals for credential requests, threats, urgency, secrecy, authority and risky actions
- [AttachmentMetadata](domain/attachment-metadata.md) — metadata-only attachment rules: dangerous and double extensions, type mismatch, macro-capable formats, bidi controls, password markers, and named signals
- [BrandImpersonation](domain/brand-impersonation.md) — typosquat, homoglyph, and TLD-swap similarity signals against protected brands (advisory, offline)
- [URL Risk](domain/url-risk.md) — static URL signals (visible vs. destination, IP, shorteners, embedded and rewritten targets); no redirect resolution
- [LocalAiContracts](domain/local-ai-contracts.md) — provider-neutral local AI runtime contracts, capability probe and explicit runtime selection (no failover)
- [EvidenceCorrelation](domain/evidence-correlation.md) — correlation keys (sender and link registrable domains, message), per-key deduplication with bounded occurrences, and the credential + impersonation composite rule
- [ImageReferences](domain/image-references.md) — image references (img, srcset, background, static CSS url) extracted through the inert HTML parser; bounded, redacted for display, no resolution or fetch
- [VerdictPolicy](domain/verdict-policy.md) — risk, classification, coverage and confidence as separate readings; trust never cancels critical evidence; unknown coverage never yields a safety claim alone; provisional thresholds and how to test them

### Application Layer

- [ClassifySelectedEmailUseCase](application/classify-use-case.md) — the main use case

### Infrastructure Layer

- [OllamaClient](infrastructure/ollama-client.md) — Ollama HTTP communication
- [HiddenHtmlEvidence](infrastructure/hidden-html-evidence.md) — structured, text-free evidence of comments and hidden HTML from the inert parser (not wired into scoring)
- [Local runtime bridge](infrastructure/local-runtime-bridge.md) — fixed-route privileged bridge, loopback endpoint isolation, limits and lifecycle
- [llama.cpp text adapter](infrastructure/llamacpp-text-adapter.md) — optional explicit llama.cpp runtime for text: envelope validation, outcomes, limits and what is unverified
- [OllamaHistory](infrastructure/ollama-history.md) — classification history
- [SecurityVerdictHistory](infrastructure/security-verdict-history.md) — security verdict history and recorded evidence
- [ClassificationPrompt](infrastructure/classification-prompt.md) — safe prompt engineering
- [ThunderbirdEmailReader](infrastructure/email-reader.md) — email reading
- [ThunderbirdTagService](infrastructure/tag-service.md) — tag management
- [ThunderbirdNotificationService](infrastructure/notification-service.md) — notifications
- [Automatic analysis stages](infrastructure/auto-analysis-stages.md) - independent security and organizational stages

### User Interface

- [Security and privacy modes](domain/privacy-modes.md) — offline (default) and local AI
- [History Popup](ui/popup.md) — classification history viewer
- [Choosing a local model](ui/model-comparison.md) — the "Which model should I use?" comparison in settings, with conditional notes for your hardware

### Extension

- [Manifest & Permissions](extension/manifest.md) — manifest.json configuration
- [Background Script](extension/background.md) — extension entry point
- [Build System](extension/build-system.md) — Vite build pipeline

---

## Design Principles

1. **Privacy first** — no data leaves the user's machine
2. **Layered independence** — business logic does not depend on Thunderbird API
3. **Rigorous validation** — every AI response is validated before being applied
4. **Untrusted content handling** — emails are treated as data, not instructions
5. **Separation of concerns** — each file has a single, clear responsibility
