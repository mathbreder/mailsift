/**
 * Read-only bridge from the legacy `DetectedSignal` output of
 * `src/domain/security-signal-detector.ts` to the versioned evidence contract.
 * The detector and its consumers are not modified; this module only reads the
 * signals they already produce.
 *
 * A legacy signal is only emitted when its condition fired, so every adapted
 * evidence has status `detected`. The legacy output cannot express
 * `not_detected` or `unknown` (e.g. a missing DMARC result is silently absent),
 * so those statuses must come from a detector that evaluates each rule explicitly.
 */

import { SECURITY_EVIDENCE_SCHEMA_VERSION, type ConfidenceLevel, type FalsePositiveRisk, type SecurityEvidence } from './evidence.js';
import { findRuleByLegacySignalCode, type SecurityRuleId } from './rule-registry.js';

export interface LegacySignalLike {
  readonly code: string;
}

export interface EvidenceCalibration {
  readonly detectionConfidence: ConfidenceLevel;
  readonly phishingConfidence: ConfidenceLevel;
  readonly falsePositiveRisk: FalsePositiveRisk;
}

/**
 * Initial, hand-assigned calibration for each rule when it is reached through
 * the legacy detector. These are judgments, not measured rates, and should be
 * revisited once real false-positive data exists.
 */
export const LEGACY_EVIDENCE_CALIBRATION: Readonly<Record<SecurityRuleId, EvidenceCalibration>> = Object.freeze({
  'auth.dmarc_fail': { detectionConfidence: 'high', phishingConfidence: 'medium', falsePositiveRisk: 'medium' },
  'domain.punycode': { detectionConfidence: 'high', phishingConfidence: 'medium', falsePositiveRisk: 'low' },
  'domain.brand_lookalike': { detectionConfidence: 'medium', phishingConfidence: 'medium', falsePositiveRisk: 'medium' },
  'sender.reply_to_mismatch': { detectionConfidence: 'high', phishingConfidence: 'low', falsePositiveRisk: 'high' },
  'link.shortener': { detectionConfidence: 'high', phishingConfidence: 'low', falsePositiveRisk: 'medium' },
  'link.ip_literal': { detectionConfidence: 'high', phishingConfidence: 'high', falsePositiveRisk: 'low' },
  'link.text_mismatch': { detectionConfidence: 'high', phishingConfidence: 'high', falsePositiveRisk: 'medium' },
  'attachment.dangerous_extension': { detectionConfidence: 'high', phishingConfidence: 'medium', falsePositiveRisk: 'low' },
  'content.urgent_account_threat': { detectionConfidence: 'medium', phishingConfidence: 'medium', falsePositiveRisk: 'medium' },
  'content.credential_request': { detectionConfidence: 'medium', phishingConfidence: 'high', falsePositiveRisk: 'low' },
  'content.unexpected_billing': { detectionConfidence: 'medium', phishingConfidence: 'medium', falsePositiveRisk: 'medium' },
  'content.artificial_urgency': { detectionConfidence: 'medium', phishingConfidence: 'low', falsePositiveRisk: 'high' },
  'history.first_contact': { detectionConfidence: 'high', phishingConfidence: 'low', falsePositiveRisk: 'high' },
  'history.known_blocked_sender': { detectionConfidence: 'high', phishingConfidence: 'medium', falsePositiveRisk: 'low' },
  'history.known_trusted_sender': { detectionConfidence: 'high', phishingConfidence: 'low', falsePositiveRisk: 'medium' },
  'history.unusual_link_domain': { detectionConfidence: 'high', phishingConfidence: 'medium', falsePositiveRisk: 'high' },
  'history.unusual_attachment_type': { detectionConfidence: 'high', phishingConfidence: 'medium', falsePositiveRisk: 'high' },
  'composite.credential_impersonation': { detectionConfidence: 'medium', phishingConfidence: 'high', falsePositiveRisk: 'low' },
});

export interface LegacyAdaptationResult {
  /** One evidence per distinct rule, in the order the rules first appear in the input. */
  readonly evidence: readonly SecurityEvidence[];
  /** Legacy codes with no registered rule. Empty when the detector and registry are in sync. */
  readonly unmappedCodes: readonly string[];
}

/**
 * Converts legacy signals into `detected` evidence. Repeated legacy signals
 * with the same code (e.g. two `link_text_mismatch` findings) collapse into a
 * single evidence for that rule, since evidence is recorded per rule.
 */
export function adaptLegacySignals(signals: readonly LegacySignalLike[]): LegacyAdaptationResult {
  const evidenceByRule = new Map<SecurityRuleId, SecurityEvidence>();
  const unmappedCodes: string[] = [];

  for (const signal of signals) {
    const rule = findRuleByLegacySignalCode(signal.code);
    if (!rule) {
      if (!unmappedCodes.includes(signal.code)) unmappedCodes.push(signal.code);
      continue;
    }
    if (evidenceByRule.has(rule.id)) continue;

    const calibration = LEGACY_EVIDENCE_CALIBRATION[rule.id];
    evidenceByRule.set(rule.id, {
      schemaVersion: SECURITY_EVIDENCE_SCHEMA_VERSION,
      ruleId: rule.id,
      ruleVersion: rule.version,
      status: 'detected',
      detectionConfidence: calibration.detectionConfidence,
      phishingConfidence: calibration.phishingConfidence,
      falsePositiveRisk: calibration.falsePositiveRisk,
      references: rule.references,
      legacySignalCode: rule.legacySignalCode,
    });
  }

  return { evidence: [...evidenceByRule.values()], unmappedCodes };
}
