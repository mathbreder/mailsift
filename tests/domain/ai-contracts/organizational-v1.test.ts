import { describe, expect, it } from 'vitest';
import {
  ALLOWED_ACTIONS,
  ALLOWED_CATEGORIES,
  ALLOWED_PRIORITIES,
  ALLOWED_RISKS,
} from '../../../src/domain/allowed-categories';
import {
  AI_CONTRACT_MAX_RESPONSE_CHARS,
  ORGANIZATIONAL_CONTRACT_V1,
  ORGANIZATIONAL_SUMMARY_MAX_CHARS,
  parseAiContract,
} from '../../../src/domain/ai-contracts/index';

const CANARY = 'SYNTHETIC-CANARY-ORG-5B1E';

const VALID = {
  categories: ['work', 'schedule'],
  priority: 'medium',
  summary: 'Resumo sintético de um relatório de teste.',
  suggested_action: 'review',
  risk: 'normal',
};

function parse(value: unknown) {
  return parseAiContract(ORGANIZATIONAL_CONTRACT_V1, JSON.stringify(value));
}

function failureOf(value: unknown) {
  const result = parse(value);
  if (result.success) {
    throw new Error('expected the response to be rejected');
  }
  return result.failure;
}

describe('organizational-v1 contract: identity and single source of truth', () => {
  it('is versioned explicitly and identifies itself by schema ID', () => {
    expect(ORGANIZATIONAL_CONTRACT_V1.id).toBe('organizational-v1');
    expect(ORGANIZATIONAL_CONTRACT_V1.version).toBe(1);
  });

  it('declares exactly the fields of the classification response', () => {
    expect(Object.keys(ORGANIZATIONAL_CONTRACT_V1.fields).sort()).toEqual(
      ['categories', 'priority', 'risk', 'suggested_action', 'summary'].sort()
    );
  });

  it('takes its enum values from the domain allow-lists', () => {
    const fields = ORGANIZATIONAL_CONTRACT_V1.fields;
    expect(fields.categories).toMatchObject({ kind: 'list', item: { values: ALLOWED_CATEGORIES } });
    expect(fields.priority).toMatchObject({ kind: 'enum', values: ALLOWED_PRIORITIES });
    expect(fields.suggested_action).toMatchObject({ kind: 'enum', values: ALLOWED_ACTIONS });
    expect(fields.risk).toMatchObject({ kind: 'enum', values: ALLOWED_RISKS });
  });
});

describe('organizational-v1 contract: positive cases', () => {
  it('accepts a complete valid object and projects it to EmailClassification', () => {
    const result = parse(VALID);
    expect(result).toEqual({
      success: true,
      value: {
        categories: ['work', 'schedule'],
        priority: 'medium',
        summary: VALID.summary,
        suggested_action: 'review',
        risk: 'normal',
      },
    });
  });

  it('accepts an empty categories list', () => {
    expect(parse({ ...VALID, categories: [] }).success).toBe(true);
  });

  it('accepts a summary exactly at the length limit', () => {
    const summary = 'a'.repeat(ORGANIZATIONAL_SUMMARY_MAX_CHARS);
    expect(parse({ ...VALID, summary }).success).toBe(true);
  });

  it('normalizes the "low_priority" echo in priority to the plain scale (regression)', () => {
    const result = parse({ ...VALID, priority: 'low_priority' });
    expect(result.success && result.value.priority).toBe('low');
  });
});

describe('organizational-v1 contract: required fields, null and types', () => {
  for (const field of Object.keys(VALID)) {
    it(`rejects a missing "${field}" field and names only the schema field`, () => {
      const rest: Record<string, unknown> = { ...VALID };
      delete rest[field];
      expect(failureOf(rest)).toEqual({
        kind: 'schema',
        code: 'SCHEMA_INVALID',
        schemaId: 'organizational-v1',
        field,
        reason: 'missing',
      });
    });

    it(`rejects a null "${field}" field`, () => {
      expect(failureOf({ ...VALID, [field]: null })).toMatchObject({
        code: 'SCHEMA_INVALID',
        field,
      });
    });
  }

  it('rejects categories that is not an array', () => {
    expect(failureOf({ ...VALID, categories: 'work' })).toMatchObject({
      field: 'categories',
      reason: 'wrong_type',
    });
  });

  it('rejects null inside the categories list', () => {
    expect(failureOf({ ...VALID, categories: [null] })).toMatchObject({
      field: 'categories',
      reason: 'wrong_type',
    });
  });

  it('rejects a non-string summary', () => {
    expect(failureOf({ ...VALID, summary: ['x'] })).toMatchObject({
      field: 'summary',
      reason: 'wrong_type',
    });
  });
});

describe('organizational-v1 contract: enums and allowed values', () => {
  it('rejects a category outside the allow-list', () => {
    expect(failureOf({ ...VALID, categories: ['work', 'marketing_blast'] })).toMatchObject({
      field: 'categories',
      reason: 'not_allowed',
    });
  });

  it('rejects a priority outside the scale', () => {
    expect(failureOf({ ...VALID, priority: 'urgent' })).toMatchObject({
      field: 'priority',
      reason: 'not_allowed',
    });
  });

  it('rejects an invalid suggested_action and risk', () => {
    expect(failureOf({ ...VALID, suggested_action: 'delete_all' })).toMatchObject({
      field: 'suggested_action',
      reason: 'not_allowed',
    });
    expect(failureOf({ ...VALID, risk: 'definitely_safe' })).toMatchObject({
      field: 'risk',
      reason: 'not_allowed',
    });
  });

  it('rejects a duplicated category', () => {
    expect(failureOf({ ...VALID, categories: ['work', 'work'] })).toMatchObject({
      field: 'categories',
      reason: 'duplicate_item',
    });
  });

  it('rejects a list longer than the number of allowed categories', () => {
    const tooMany = Array.from({ length: ALLOWED_CATEGORIES.length + 1 }, () => 'work');
    expect(failureOf({ ...VALID, categories: tooMany })).toMatchObject({
      field: 'categories',
      reason: 'too_many_items',
    });
  });
});

describe('organizational-v1 contract: bounds', () => {
  it('rejects a summary one character over the limit', () => {
    const summary = 'a'.repeat(ORGANIZATIONAL_SUMMARY_MAX_CHARS + 1);
    expect(failureOf({ ...VALID, summary })).toMatchObject({ field: 'summary', reason: 'too_long' });
  });

  it('rejects an empty or whitespace-only summary', () => {
    expect(failureOf({ ...VALID, summary: '   ' })).toMatchObject({ field: 'summary', reason: 'empty' });
  });

  it('rejects model text longer than the response limit before parsing it', () => {
    const padded = JSON.stringify({
      ...VALID,
      summary: 'a'.repeat(AI_CONTRACT_MAX_RESPONSE_CHARS),
    });
    expect(padded.length).toBeGreaterThan(AI_CONTRACT_MAX_RESPONSE_CHARS);
    expect(parseAiContract(ORGANIZATIONAL_CONTRACT_V1, padded)).toEqual({
      success: false,
      failure: { kind: 'parse', code: 'RESPONSE_TOO_LARGE', schemaId: 'organizational-v1' },
    });
  });
});

describe('organizational-v1 contract: structure and unknown keys', () => {
  it('rejects extra properties', () => {
    expect(failureOf({ ...VALID, extra: 'value' })).toEqual({
      kind: 'schema',
      code: 'SCHEMA_INVALID',
      schemaId: 'organizational-v1',
      field: null,
      reason: 'unknown_key',
    });
  });

  it('rejects an own __proto__ key as an unknown key', () => {
    const raw = `{"__proto__":{"risk":"normal"},${JSON.stringify(VALID).slice(1)}`;
    expect(parseAiContract(ORGANIZATIONAL_CONTRACT_V1, raw)).toMatchObject({
      success: false,
      failure: { reason: 'unknown_key' },
    });
  });

  for (const root of [['normal'], 'text', 42, null, true]) {
    it(`rejects a non-object root (${JSON.stringify(root)})`, () => {
      expect(failureOf(root)).toMatchObject({ code: 'SCHEMA_INVALID', field: null, reason: 'not_object' });
    });
  }

  it('reports malformed JSON as a parse failure, not a schema failure', () => {
    expect(parseAiContract(ORGANIZATIONAL_CONTRACT_V1, '{"categories": [')).toEqual({
      success: false,
      failure: { kind: 'parse', code: 'JSON_INVALID', schemaId: 'organizational-v1' },
    });
  });

  it('reports prose as a parse failure', () => {
    expect(parseAiContract(ORGANIZATIONAL_CONTRACT_V1, 'Claro! Aqui está a análise.')).toMatchObject({
      success: false,
      failure: { kind: 'parse', code: 'JSON_INVALID' },
    });
  });
});

describe('organizational-v1 contract: diagnostics never echo model values', () => {
  it('keeps the canary out of the failure object for invalid enum values and extra keys', () => {
    const failures = [
      failureOf({ ...VALID, risk: CANARY }),
      failureOf({ ...VALID, categories: [CANARY] }),
      failureOf({ ...VALID, [CANARY]: 'x' }),
      failureOf({ ...VALID, summary: `${CANARY} ${'a'.repeat(ORGANIZATIONAL_SUMMARY_MAX_CHARS)}` }),
    ];
    for (const failure of failures) {
      expect(JSON.stringify(failure)).not.toContain(CANARY);
    }
  });
});
