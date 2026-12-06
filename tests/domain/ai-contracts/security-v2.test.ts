import { describe, expect, it } from 'vitest';
import {
  SECURITY_CONTRACT_V1,
  SECURITY_CONTRACT_V2,
  SECURITY_OBSERVATIONS_MAX_ITEMS,
  parseAiContract,
} from '../../../src/domain/ai-contracts/index';

const BASE = { classification: 'suspicious', confidence: 'medium' };
const OBSERVATION = { reasonCode: 'FIRST_CONTACT', evidenceIds: ['history.first_contact'] };

function parse(value: unknown) {
  return parseAiContract(SECURITY_CONTRACT_V2, JSON.stringify(value));
}

function failureOf(value: unknown) {
  const result = parse(value);
  if (result.success) throw new Error('expected rejection');
  return result.failure;
}

describe('security-v2 contract', () => {
  it('identifies itself and leaves security-v1 untouched', () => {
    expect(SECURITY_CONTRACT_V2.id).toBe('security-v2');
    expect(SECURITY_CONTRACT_V2.version).toBe(2);
    expect(SECURITY_CONTRACT_V1.id).toBe('security-v1');
    expect(Object.keys(SECURITY_CONTRACT_V1.fields).sort()).toEqual(['classification', 'confidence', 'reasons', 'summary']);
  });

  it('accepts classification, confidence and structured observations', () => {
    const result = parse({ ...BASE, observations: [OBSERVATION] });
    expect(result).toEqual({
      success: true,
      value: { classification: 'suspicious', confidence: 'medium', observations: [OBSERVATION] },
    });
  });

  it('accepts a response without observations', () => {
    const result = parse(BASE);
    expect(result.success && result.value.observations).toEqual([]);
  });

  it('accepts a security-v1 shaped response but never returns its free text', () => {
    const result = parse({ ...BASE, summary: 'Domínio recém-registrado.', reasons: ['SPF aprovado'] });
    expect(result.success).toBe(true);
    expect(JSON.stringify(result)).not.toContain('recém-registrado');
    expect(JSON.stringify(result)).not.toContain('SPF');
  });

  it('rejects a reason code outside the closed set', () => {
    const failure = failureOf({ ...BASE, observations: [{ reasonCode: 'DOMAIN_NEWLY_REGISTERED', evidenceIds: ['a'] }] });
    expect(failure).toMatchObject({ kind: 'schema', field: 'observations', reason: 'not_allowed' });
  });

  it('rejects unknown keys at the root and inside an observation', () => {
    expect(failureOf({ ...BASE, spf: 'pass' })).toMatchObject({ reason: 'unknown_key' });
    expect(failureOf({ ...BASE, observations: [{ ...OBSERVATION, text: 'livre' }] })).toMatchObject({
      field: 'observations',
      reason: 'unknown_key',
    });
  });

  it('rejects an observation missing a field or with wrong types', () => {
    expect(failureOf({ ...BASE, observations: [{ reasonCode: 'FIRST_CONTACT' }] })).toMatchObject({ reason: 'missing' });
    expect(failureOf({ ...BASE, observations: [{ reasonCode: 'FIRST_CONTACT', evidenceIds: 'x' }] })).toMatchObject({
      reason: 'wrong_type',
    });
    expect(failureOf({ ...BASE, observations: ['FIRST_CONTACT'] })).toMatchObject({ reason: 'wrong_type' });
    expect(failureOf({ ...BASE, observations: null })).toMatchObject({ reason: 'wrong_type' });
  });

  it('bounds the observation list and the evidence id list', () => {
    const many = Array.from({ length: SECURITY_OBSERVATIONS_MAX_ITEMS + 1 }, () => OBSERVATION);
    expect(failureOf({ ...BASE, observations: many })).toMatchObject({ reason: 'too_many_items' });
    const exactly = Array.from({ length: SECURITY_OBSERVATIONS_MAX_ITEMS }, () => OBSERVATION);
    expect(parse({ ...BASE, observations: exactly }).success).toBe(true);
    expect(
      failureOf({ ...BASE, observations: [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['a', 'b', 'c', 'd', 'e'] }] })
    ).toMatchObject({ reason: 'too_many_items' });
  });

  it('bounds the length of an evidence id and rejects an empty one', () => {
    expect(
      failureOf({ ...BASE, observations: [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['x'.repeat(65)] }] })
    ).toMatchObject({ reason: 'too_long' });
    expect(
      failureOf({ ...BASE, observations: [{ reasonCode: 'FIRST_CONTACT', evidenceIds: ['  '] }] })
    ).toMatchObject({ reason: 'empty' });
  });

  it('keeps rejecting an invalid classification or confidence', () => {
    expect(failureOf({ ...BASE, classification: 'definitely_safe' })).toMatchObject({ field: 'classification' });
    expect(failureOf({ ...BASE, confidence: 'certain' })).toMatchObject({ field: 'confidence' });
  });

  it('never echoes model values in a failure', () => {
    const failure = failureOf({ ...BASE, observations: [{ reasonCode: 'SYNTHETIC-CANARY-V2', evidenceIds: ['a'] }] });
    expect(JSON.stringify(failure)).not.toContain('SYNTHETIC-CANARY-V2');
  });
});
