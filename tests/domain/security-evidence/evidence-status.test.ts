import { describe, expect, it } from 'vitest';
import {
  CONFIDENCE_LEVELS,
  EVIDENCE_STATUSES,
  SECURITY_EVIDENCE_SCHEMA_VERSION,
  validateSecurityEvidence,
} from '../../../src/domain/security-evidence/index';

function evidence(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    schemaVersion: SECURITY_EVIDENCE_SCHEMA_VERSION,
    ruleId: 'auth.dmarc_fail',
    ruleVersion: 1,
    status: 'detected',
    detectionConfidence: 'high',
    phishingConfidence: 'medium',
    falsePositiveRisk: 'medium',
    references: ['RFC 7489 (DMARC)'],
    ...overrides,
  };
}

describe('evidence status and confidence vocabulary', () => {
  it('defines exactly detected, not_detected and unknown as statuses', () => {
    expect([...EVIDENCE_STATUSES]).toEqual(['detected', 'not_detected', 'unknown']);
  });

  it('keeps unknown distinct from not_detected', () => {
    expect('unknown').not.toBe('not_detected');
    const notDetected = validateSecurityEvidence(
      evidence({ status: 'not_detected', detectionConfidence: 'high' })
    );
    const unknown = validateSecurityEvidence(
      evidence({ status: 'unknown', detectionConfidence: 'unknown' })
    );
    expect(notDetected.success).toBe(true);
    expect(unknown.success).toBe(true);
    if (notDetected.success && unknown.success) {
      expect(notDetected.value.status).not.toBe(unknown.value.status);
    }
  });

  it('requires detectionConfidence "unknown" when status is "unknown"', () => {
    const result = validateSecurityEvidence(
      evidence({ status: 'unknown', detectionConfidence: 'high' })
    );
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.errors).toContain('detectionConfidence must be "unknown" when status is "unknown"');
    }
  });

  it('exposes the confidence scale with unknown as the lowest sentinel', () => {
    expect([...CONFIDENCE_LEVELS]).toEqual(['unknown', 'low', 'medium', 'high']);
  });
});
