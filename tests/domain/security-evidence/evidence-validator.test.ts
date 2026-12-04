import { describe, expect, it } from 'vitest';
import {
  SECURITY_EVIDENCE_SCHEMA_VERSION,
  adaptLegacySignals,
  validateSecurityEvidence,
} from '../../../src/domain/security-evidence/index';

function validRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schemaVersion: SECURITY_EVIDENCE_SCHEMA_VERSION,
    ruleId: 'link.ip_literal',
    ruleVersion: 1,
    status: 'detected',
    detectionConfidence: 'high',
    phishingConfidence: 'high',
    falsePositiveRisk: 'low',
    references: ['RFC 3986 section 3.2.2 (Host)'],
    ...overrides,
  };
}

describe('validateSecurityEvidence', () => {
  it('accepts a well-formed record and returns a normalized copy', () => {
    const input = validRecord({ legacySignalCode: 'ip_literal_link' });
    const result = validateSecurityEvidence(input);

    expect(result).toEqual({ success: true, value: input });
    if (result.success) {
      expect(Object.isFrozen(result.value.references)).toBe(true);
    }
  });

  it('rejects a record with a missing ruleId', () => {
    const { ruleId: _omitted, ...withoutRuleId } = validRecord();
    const result = validateSecurityEvidence(withoutRuleId);

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.errors).toContain('ruleId is required');
    }
  });

  it('rejects a ruleId that is not registered', () => {
    const result = validateSecurityEvidence(validRecord({ ruleId: 'auth_dmarc_fail' }));

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.errors.join(' ')).toContain('is not a registered security rule');
    }
  });

  it('rejects an unknown status value', () => {
    const result = validateSecurityEvidence(validRecord({ status: 'maybe' }));

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.errors.join(' ')).toContain('status "maybe"');
    }
  });

  it('rejects unknown confidence and false-positive values', () => {
    const result = validateSecurityEvidence(
      validRecord({ phishingConfidence: 'certain', falsePositiveRisk: 'none' })
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.errors).toHaveLength(2);
    }
  });

  it('rejects a wrong schemaVersion', () => {
    const result = validateSecurityEvidence(validRecord({ schemaVersion: 2 }));

    expect(result.success).toBe(false);
  });

  it('rejects non-string references and a non-positive ruleVersion', () => {
    const result = validateSecurityEvidence(
      validRecord({ references: ['ok', 3], ruleVersion: 0 })
    );

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.errors).toEqual([
        'ruleVersion must be a positive integer',
        'references must be an array of strings',
      ]);
    }
  });

  it('rejects non-object inputs', () => {
    for (const input of [null, undefined, 'evidence', 7, []]) {
      expect(validateSecurityEvidence(input).success).toBe(false);
    }
  });

  it('accepts every evidence produced by the legacy adapter', () => {
    const { evidence } = adaptLegacySignals([
      { code: 'auth_dmarc_fail' },
      { code: 'first_contact' },
      { code: 'dangerous_attachment' },
    ]);

    expect(evidence.length).toBe(3);
    for (const item of evidence) {
      expect(validateSecurityEvidence(item)).toEqual({ success: true, value: item });
    }
  });
});
