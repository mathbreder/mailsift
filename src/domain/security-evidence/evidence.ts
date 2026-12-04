/**
 * Versioned evidence contract for the security analysis. One `SecurityEvidence`
 * records the outcome of one registered rule for one email.
 *
 * Status and confidence are deliberately separate axes:
 * - `status` says whether the rule fired (`detected`), did not fire
 *   (`not_detected`), or could not be evaluated (`unknown`, e.g. no trusted
 *   Authentication-Results header). `unknown` is never a synonym for absence.
 * - `detectionConfidence` says how sure the system is that the observed
 *   condition is real.
 * - `phishingConfidence` says how strongly the condition, if real, points to
 *   phishing.
 * - `falsePositiveRisk` says how often the condition occurs in legitimate mail.
 */

import type { SecurityRuleId } from './rule-registry.js';

export const SECURITY_EVIDENCE_SCHEMA_VERSION = 1 as const;

export type SecurityEvidenceSchemaVersion = typeof SECURITY_EVIDENCE_SCHEMA_VERSION;

export const EVIDENCE_STATUSES: readonly EvidenceStatus[] = Object.freeze([
  'detected',
  'not_detected',
  'unknown',
] as const);

export type EvidenceStatus = 'detected' | 'not_detected' | 'unknown';

export const CONFIDENCE_LEVELS: readonly ConfidenceLevel[] = Object.freeze([
  'unknown',
  'low',
  'medium',
  'high',
] as const);

export type ConfidenceLevel = 'unknown' | 'low' | 'medium' | 'high';

export const FALSE_POSITIVE_RISK_LEVELS: readonly FalsePositiveRisk[] = Object.freeze([
  'low',
  'medium',
  'high',
] as const);

export type FalsePositiveRisk = 'low' | 'medium' | 'high';

export interface SecurityEvidence {
  readonly schemaVersion: SecurityEvidenceSchemaVersion;
  readonly ruleId: SecurityRuleId;
  readonly ruleVersion: number;
  readonly status: EvidenceStatus;
  /** `unknown` whenever `status` is `unknown`. */
  readonly detectionConfidence: ConfidenceLevel;
  readonly phishingConfidence: ConfidenceLevel;
  readonly falsePositiveRisk: FalsePositiveRisk;
  readonly references: readonly string[];
  /** Legacy `DetectedSignal.code` this evidence was adapted from, when applicable. */
  readonly legacySignalCode?: string;
}
