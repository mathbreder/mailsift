import {
  CONFIDENCE_LEVELS,
  EVIDENCE_STATUSES,
  FALSE_POSITIVE_RISK_LEVELS,
  SECURITY_EVIDENCE_SCHEMA_VERSION,
  type ConfidenceLevel,
  type EvidenceStatus,
  type FalsePositiveRisk,
  type SecurityEvidence,
} from './evidence.js';
import { isSecurityRuleId } from './rule-registry.js';

export type EvidenceValidationResult =
  | { success: true; value: SecurityEvidence }
  | { success: false; errors: readonly string[] };

/**
 * Validates untrusted input (e.g. persisted or externally produced evidence)
 * against the v1 `SecurityEvidence` contract. Rejects the whole record on any
 * error, never coerces values, and reports every problem found.
 */
export function validateSecurityEvidence(input: unknown): EvidenceValidationResult {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return { success: false, errors: ['evidence must be a non-null object'] };
  }

  const record = input as Record<string, unknown>;
  const errors: string[] = [];

  if (record.schemaVersion !== SECURITY_EVIDENCE_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${SECURITY_EVIDENCE_SCHEMA_VERSION}`);
  }

  if (record.ruleId === undefined) {
    errors.push('ruleId is required');
  } else if (!isSecurityRuleId(record.ruleId)) {
    errors.push(`ruleId "${String(record.ruleId)}" is not a registered security rule`);
  }

  if (!isPositiveInteger(record.ruleVersion)) {
    errors.push('ruleVersion must be a positive integer');
  }

  const status = record.status;
  if (!isOneOf<EvidenceStatus>(status, EVIDENCE_STATUSES)) {
    errors.push(`status "${String(status)}" must be one of ${EVIDENCE_STATUSES.join(', ')}`);
  }

  const detection = record.detectionConfidence;
  if (!isOneOf<ConfidenceLevel>(detection, CONFIDENCE_LEVELS)) {
    errors.push(`detectionConfidence "${String(detection)}" must be one of ${CONFIDENCE_LEVELS.join(', ')}`);
  } else if (status === 'unknown' && detection !== 'unknown') {
    errors.push('detectionConfidence must be "unknown" when status is "unknown"');
  }

  const phishing = record.phishingConfidence;
  if (!isOneOf<ConfidenceLevel>(phishing, CONFIDENCE_LEVELS)) {
    errors.push(`phishingConfidence "${String(phishing)}" must be one of ${CONFIDENCE_LEVELS.join(', ')}`);
  }

  const fpRisk = record.falsePositiveRisk;
  if (!isOneOf<FalsePositiveRisk>(fpRisk, FALSE_POSITIVE_RISK_LEVELS)) {
    errors.push(
      `falsePositiveRisk "${String(fpRisk)}" must be one of ${FALSE_POSITIVE_RISK_LEVELS.join(', ')}`
    );
  }

  const references = record.references;
  if (!Array.isArray(references) || !references.every((ref) => typeof ref === 'string')) {
    errors.push('references must be an array of strings');
  }

  if (record.legacySignalCode !== undefined && typeof record.legacySignalCode !== 'string') {
    errors.push('legacySignalCode must be a string when present');
  }

  if (errors.length > 0) {
    return { success: false, errors };
  }

  const value: SecurityEvidence = {
    schemaVersion: SECURITY_EVIDENCE_SCHEMA_VERSION,
    ruleId: record.ruleId as SecurityEvidence['ruleId'],
    ruleVersion: record.ruleVersion as number,
    status: status as EvidenceStatus,
    detectionConfidence: detection as ConfidenceLevel,
    phishingConfidence: phishing as ConfidenceLevel,
    falsePositiveRisk: fpRisk as FalsePositiveRisk,
    references: Object.freeze([...(references as string[])]),
    ...(typeof record.legacySignalCode === 'string'
      ? { legacySignalCode: record.legacySignalCode }
      : {}),
  };

  return { success: true, value };
}

function isOneOf<T extends string>(value: unknown, allowed: readonly T[]): value is T {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}
