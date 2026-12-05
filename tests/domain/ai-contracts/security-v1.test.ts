import { describe, expect, it } from 'vitest';
import { ALLOWED_SECURITY_CLASSIFICATIONS } from '../../../src/domain/security-verdict';
import {
  ORGANIZATIONAL_CONTRACT_V1,
  SECURITY_CONTRACT_V1,
  SECURITY_REASON_MAX_CHARS,
  SECURITY_REASONS_MAX_ITEMS,
  SECURITY_SUMMARY_MAX_CHARS,
  parseAiContract,
} from '../../../src/domain/ai-contracts/index';

const CANARY = 'SYNTHETIC-CANARY-SEC-9D42';

const VALID = {
  classification: 'suspicious',
  confidence: 'medium',
  summary: 'Resumo sintético do veredito de teste.',
  reasons: ['Link com domínio sintético divergente', 'Urgência artificial no assunto'],
};

function parse(value: unknown) {
  return parseAiContract(SECURITY_CONTRACT_V1, JSON.stringify(value));
}

function failureOf(value: unknown) {
  const result = parse(value);
  if (result.success) {
    throw new Error('expected the response to be rejected');
  }
  return result.failure;
}

describe('security-v1 contract: identity and single source of truth', () => {
  it('is versioned explicitly and identifies itself by schema ID', () => {
    expect(SECURITY_CONTRACT_V1.id).toBe('security-v1');
    expect(SECURITY_CONTRACT_V1.version).toBe(1);
  });

  it('declares exactly the model-authored fields (no score or signals)', () => {
    expect(Object.keys(SECURITY_CONTRACT_V1.fields).sort()).toEqual(
      ['classification', 'confidence', 'reasons', 'summary'].sort()
    );
  });

  it('takes the classification values from the domain allow-list', () => {
    expect(SECURITY_CONTRACT_V1.fields.classification).toMatchObject({
      kind: 'enum',
      values: ALLOWED_SECURITY_CLASSIFICATIONS,
    });
  });
});

describe('security-v1 contract: positive cases', () => {
  it('accepts a valid verdict and projects it to the content shape', () => {
    expect(parse(VALID)).toEqual({ success: true, value: VALID });
  });

  it('accepts every allowed classification', () => {
    for (const classification of ALLOWED_SECURITY_CLASSIFICATIONS) {
      expect(parse({ ...VALID, classification }).success).toBe(true);
    }
  });

  it('accepts an empty reasons list', () => {
    expect(parse({ ...VALID, reasons: [] }).success).toBe(true);
  });

  it('accepts the maximum number of reasons, each at the length limit', () => {
    const reasons = Array.from({ length: SECURITY_REASONS_MAX_ITEMS }, () =>
      'r'.repeat(SECURITY_REASON_MAX_CHARS)
    );
    expect(parse({ ...VALID, reasons }).success).toBe(true);
  });
});

describe('security-v1 contract: negative cases', () => {
  for (const field of Object.keys(VALID)) {
    it(`rejects a missing "${field}" field`, () => {
      const rest: Record<string, unknown> = { ...VALID };
      delete rest[field];
      expect(failureOf(rest)).toMatchObject({ code: 'SCHEMA_INVALID', field, reason: 'missing' });
    });
  }

  it('rejects a classification outside the allow-list', () => {
    expect(failureOf({ ...VALID, classification: 'definitely_safe' })).toMatchObject({
      field: 'classification',
      reason: 'not_allowed',
    });
  });

  it('rejects a confidence outside low, medium and high', () => {
    expect(failureOf({ ...VALID, confidence: 'certain' })).toMatchObject({
      field: 'confidence',
      reason: 'not_allowed',
    });
  });

  it('rejects a non-list reasons field and null reasons', () => {
    expect(failureOf({ ...VALID, reasons: 'one reason' })).toMatchObject({
      field: 'reasons',
      reason: 'wrong_type',
    });
    expect(failureOf({ ...VALID, reasons: null })).toMatchObject({ field: 'reasons', reason: 'wrong_type' });
  });

  it('rejects non-string and null items in reasons', () => {
    expect(failureOf({ ...VALID, reasons: [42] })).toMatchObject({ field: 'reasons', reason: 'wrong_type' });
    expect(failureOf({ ...VALID, reasons: [null] })).toMatchObject({ field: 'reasons', reason: 'wrong_type' });
  });

  it('rejects an empty reason string', () => {
    expect(failureOf({ ...VALID, reasons: [''] })).toMatchObject({ field: 'reasons', reason: 'empty' });
  });

  it('rejects more reasons than the limit', () => {
    const reasons = Array.from({ length: SECURITY_REASONS_MAX_ITEMS + 1 }, () => 'reason');
    expect(failureOf({ ...VALID, reasons })).toMatchObject({ field: 'reasons', reason: 'too_many_items' });
  });

  it('rejects a reason and a summary over their length limits', () => {
    expect(
      failureOf({ ...VALID, reasons: ['r'.repeat(SECURITY_REASON_MAX_CHARS + 1)] })
    ).toMatchObject({ field: 'reasons', reason: 'too_long' });
    expect(
      failureOf({ ...VALID, summary: 's'.repeat(SECURITY_SUMMARY_MAX_CHARS + 1) })
    ).toMatchObject({ field: 'summary', reason: 'too_long' });
  });

  it('rejects a summary that is only whitespace', () => {
    expect(failureOf({ ...VALID, summary: '\n\t ' })).toMatchObject({ field: 'summary', reason: 'empty' });
  });

  it('rejects a risk score supplied by the model (score is deterministic)', () => {
    expect(failureOf({ ...VALID, riskScore: 95 })).toEqual({
      kind: 'schema',
      code: 'SCHEMA_INVALID',
      schemaId: 'security-v1',
      field: null,
      reason: 'unknown_key',
    });
  });

  it('rejects a non-object root and reports malformed JSON as a parse failure', () => {
    expect(failureOf(['suspicious'])).toMatchObject({ reason: 'not_object' });
    expect(parseAiContract(SECURITY_CONTRACT_V1, 'veredito: suspicious')).toMatchObject({
      success: false,
      failure: { kind: 'parse', code: 'JSON_INVALID', schemaId: 'security-v1' },
    });
  });
});

describe('security-v1 contract: schema IDs are not interchangeable', () => {
  it('rejects an organizational response when validated as a security verdict', () => {
    const organizational = {
      categories: ['work'],
      priority: 'high',
      summary: 'Resumo.',
      suggested_action: 'reply',
      risk: 'normal',
    };
    expect(parseAiContract(SECURITY_CONTRACT_V1, JSON.stringify(organizational))).toMatchObject({
      success: false,
      failure: { schemaId: 'security-v1', field: 'classification', reason: 'missing' },
    });
  });

  it('rejects a security verdict when validated as an organizational classification', () => {
    expect(parseAiContract(ORGANIZATIONAL_CONTRACT_V1, JSON.stringify(VALID))).toMatchObject({
      success: false,
      failure: { schemaId: 'organizational-v1', field: 'categories', reason: 'missing' },
    });
  });
});

describe('security-v1 contract: diagnostics never echo model values', () => {
  it('keeps the canary out of every failure', () => {
    const failures = [
      failureOf({ ...VALID, classification: CANARY }),
      failureOf({ ...VALID, reasons: [CANARY, null] }),
      failureOf({ ...VALID, [CANARY]: 1 }),
      failureOf({ ...VALID, confidence: CANARY }),
      failureOf({ ...VALID, reasons: [`${'r'.repeat(SECURITY_REASON_MAX_CHARS)}${CANARY}`] }),
    ];
    for (const failure of failures) {
      expect(JSON.stringify(failure)).not.toContain(CANARY);
    }
  });
});
