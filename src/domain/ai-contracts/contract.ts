/**
 * Versioned contracts for structured AI responses.
 *
 * A contract is a trusted, code-defined description of the JSON object the
 * model must return: required fields, enum values, bounded strings and
 * bounded lists. Validation is the only consumer of the description, so the
 * production validator and the tests cannot drift apart. The schema is
 * selected by its ID in code, never by the model output or the email content.
 *
 * Failures carry only fixed codes, schema field names and reason codes. They
 * never carry the model's values, keys or raw text, so they can be shown or
 * stored without leaking email or model content.
 */

export type AiSchemaId = 'organizational-v1' | 'security-v1' | 'security-v2';

export type SchemaFailureReason =
  | 'not_object'
  | 'missing'
  | 'unknown_key'
  | 'wrong_type'
  | 'not_allowed'
  | 'empty'
  | 'too_long'
  | 'too_many_items'
  | 'duplicate_item';

export type AiContractFailure =
  | {
      readonly kind: 'parse';
      readonly code: 'JSON_INVALID' | 'RESPONSE_TOO_LARGE';
      readonly schemaId: AiSchemaId;
    }
  | {
      readonly kind: 'schema';
      readonly code: 'SCHEMA_INVALID';
      readonly schemaId: AiSchemaId;
      readonly field: string | null;
      readonly reason: SchemaFailureReason;
    };

export type ScalarRule =
  | {
      readonly kind: 'enum';
      readonly values: readonly string[];
      readonly normalize?: (value: string) => string;
    }
  | { readonly kind: 'text'; readonly maxLength: number };

export interface ListRule {
  readonly kind: 'list';
  readonly item: ScalarRule;
  readonly maxItems: number;
  readonly unique: boolean;
}

/** List of objects whose keys are exactly `shape`; each value is a scalar or a list of scalars. */
export interface ObjectListRule {
  readonly kind: 'object_list';
  readonly shape: Readonly<Record<string, ScalarRule | ListRule>>;
  readonly maxItems: number;
}

/** `optional` fields may be absent; when present they are validated like any other. */
export type FieldRule = (ScalarRule | ListRule | ObjectListRule) & { readonly optional?: boolean };

export interface AiContract<T> {
  readonly id: AiSchemaId;
  readonly version: number;
  readonly fields: Readonly<Record<string, FieldRule>>;
  readonly project: (fields: Readonly<Record<string, unknown>>) => T;
}

export type ContractParseResult<T> =
  | { readonly success: true; readonly value: T }
  | { readonly success: false; readonly failure: AiContractFailure };

/**
 * Upper bound, in UTF-16 code units, for the model text accepted before
 * `JSON.parse`. Larger text is rejected without being parsed.
 */
export const AI_CONTRACT_MAX_RESPONSE_CHARS = 16_384;

type FieldCheck = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly reason: SchemaFailureReason };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function checkScalar(rule: ScalarRule, value: unknown): FieldCheck {
  if (typeof value !== 'string') {
    return { ok: false, reason: 'wrong_type' };
  }
  if (rule.kind === 'enum') {
    const normalized = rule.normalize ? rule.normalize(value) : value;
    return rule.values.includes(normalized)
      ? { ok: true, value: normalized }
      : { ok: false, reason: 'not_allowed' };
  }
  if (value.trim().length === 0) {
    return { ok: false, reason: 'empty' };
  }
  if (value.length > rule.maxLength) {
    return { ok: false, reason: 'too_long' };
  }
  return { ok: true, value };
}

function checkList(rule: ListRule, value: unknown): FieldCheck {
  if (!Array.isArray(value)) {
    return { ok: false, reason: 'wrong_type' };
  }
  if (value.length > rule.maxItems) {
    return { ok: false, reason: 'too_many_items' };
  }
  const items: unknown[] = [];
  for (const item of value) {
    const checked = checkScalar(rule.item, item);
    if (!checked.ok) {
      return checked;
    }
    items.push(checked.value);
  }
  if (rule.unique && new Set(items).size !== items.length) {
    return { ok: false, reason: 'duplicate_item' };
  }
  return { ok: true, value: items };
}

function checkObjectList(rule: ObjectListRule, value: unknown): FieldCheck {
  if (!Array.isArray(value)) {
    return { ok: false, reason: 'wrong_type' };
  }
  if (value.length > rule.maxItems) {
    return { ok: false, reason: 'too_many_items' };
  }
  const items: Record<string, unknown>[] = [];
  for (const item of value) {
    if (!isPlainObject(item)) {
      return { ok: false, reason: 'wrong_type' };
    }
    const checkedItem: Record<string, unknown> = {};
    for (const [name, fieldRule] of Object.entries(rule.shape)) {
      if (!Object.prototype.hasOwnProperty.call(item, name)) {
        return { ok: false, reason: 'missing' };
      }
      const checked = fieldRule.kind === 'list' ? checkList(fieldRule, item[name]) : checkScalar(fieldRule, item[name]);
      if (!checked.ok) {
        return checked;
      }
      checkedItem[name] = checked.value;
    }
    for (const key of Object.keys(item)) {
      if (!Object.prototype.hasOwnProperty.call(rule.shape, key)) {
        return { ok: false, reason: 'unknown_key' };
      }
    }
    items.push(checkedItem);
  }
  return { ok: true, value: items };
}

function checkField(rule: FieldRule, value: unknown): FieldCheck {
  if (rule.kind === 'list') {
    return checkList(rule, value);
  }
  if (rule.kind === 'object_list') {
    return checkObjectList(rule, value);
  }
  return checkScalar(rule, value);
}

function validateObject(
  contract: AiContract<unknown>,
  input: unknown
): { ok: true; fields: Record<string, unknown> } | { ok: false; field: string | null; reason: SchemaFailureReason } {
  if (!isPlainObject(input)) {
    return { ok: false, field: null, reason: 'not_object' };
  }

  const fields: Record<string, unknown> = {};
  for (const [name, rule] of Object.entries(contract.fields)) {
    if (!Object.prototype.hasOwnProperty.call(input, name)) {
      if (rule.optional) {
        continue;
      }
      return { ok: false, field: name, reason: 'missing' };
    }
    const checked = checkField(rule, input[name]);
    if (!checked.ok) {
      return { ok: false, field: name, reason: checked.reason };
    }
    fields[name] = checked.value;
  }

  for (const key of Object.keys(input)) {
    if (!Object.prototype.hasOwnProperty.call(contract.fields, key)) {
      return { ok: false, field: null, reason: 'unknown_key' };
    }
  }

  return { ok: true, fields };
}

/**
 * Parses and validates one model response against a contract. Text larger
 * than `AI_CONTRACT_MAX_RESPONSE_CHARS` is rejected before parsing; malformed
 * JSON is a parse failure; anything that is not exactly the contract object
 * is a schema failure.
 */
export function parseAiContract<T>(contract: AiContract<T>, raw: string): ContractParseResult<T> {
  if (raw.length > AI_CONTRACT_MAX_RESPONSE_CHARS) {
    return {
      success: false,
      failure: { kind: 'parse', code: 'RESPONSE_TOO_LARGE', schemaId: contract.id },
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return {
      success: false,
      failure: { kind: 'parse', code: 'JSON_INVALID', schemaId: contract.id },
    };
  }

  const validated = validateObject(contract as AiContract<unknown>, parsed);
  if (!validated.ok) {
    return {
      success: false,
      failure: {
        kind: 'schema',
        code: 'SCHEMA_INVALID',
        schemaId: contract.id,
        field: validated.field,
        reason: validated.reason,
      },
    };
  }

  return { success: true, value: contract.project(validated.fields) };
}
