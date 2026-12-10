import { describe, expect, it } from 'vitest';
import {
  applyCorrection,
  effectiveClassification,
  validateCorrectionInput,
  type VerdictCorrection,
} from '../../src/domain/verdict-correction';

const KNOWN = new Set(['v-1', 'v-2']);

function sequence(prefix: string): () => string {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

describe('validateCorrectionInput', () => {
  it('accepts a known verdict and an allowed classification', () => {
    expect(validateCorrectionInput({ verdictId: 'v-1', classification: 'probably_safe' }, KNOWN)).toEqual({
      ok: true,
      value: { verdictId: 'v-1', classification: 'probably_safe' },
    });
  });

  it('ignores extra fields and does not copy them', () => {
    const result = validateCorrectionInput(
      { verdictId: 'v-1', classification: 'spam', body: 'secret text', from: 'a@b.example' },
      KNOWN
    );
    expect(result).toEqual({ ok: true, value: { verdictId: 'v-1', classification: 'spam' } });
  });

  it('rejects non-object input', () => {
    expect(validateCorrectionInput(null, KNOWN)).toEqual({ ok: false, problem: 'not_an_object' });
    expect(validateCorrectionInput('v-1', KNOWN)).toEqual({ ok: false, problem: 'not_an_object' });
    expect(validateCorrectionInput(['v-1'], KNOWN)).toEqual({ ok: false, problem: 'not_an_object' });
  });

  it('rejects a missing, empty or non-string verdict id', () => {
    expect(validateCorrectionInput({ classification: 'spam' }, KNOWN)).toEqual({ ok: false, problem: 'missing_verdict_id' });
    expect(validateCorrectionInput({ verdictId: '  ', classification: 'spam' }, KNOWN)).toEqual({
      ok: false,
      problem: 'missing_verdict_id',
    });
    expect(validateCorrectionInput({ verdictId: 7, classification: 'spam' }, KNOWN)).toEqual({
      ok: false,
      problem: 'missing_verdict_id',
    });
  });

  it('rejects a verdict id that is not in the history', () => {
    expect(validateCorrectionInput({ verdictId: 'v-9', classification: 'spam' }, KNOWN)).toEqual({
      ok: false,
      problem: 'unknown_verdict',
    });
  });

  it('rejects a classification outside the allowed list', () => {
    expect(validateCorrectionInput({ verdictId: 'v-1', classification: 'definitely_safe' }, KNOWN)).toEqual({
      ok: false,
      problem: 'invalid_classification',
    });
    expect(validateCorrectionInput({ verdictId: 'v-1', classification: undefined }, KNOWN)).toEqual({
      ok: false,
      problem: 'invalid_classification',
    });
  });

  it('accepts only controlled reason codes and rejects free text', () => {
    expect(validateCorrectionInput({ verdictId: 'v-1', classification: 'spam', reasonCode: 'missed_threat' }, KNOWN)).toEqual({
      ok: true,
      value: { verdictId: 'v-1', classification: 'spam', reasonCode: 'missed_threat' },
    });
    expect(validateCorrectionInput({ verdictId: 'v-1', classification: 'spam', reasonCode: 'because email looked odd' }, KNOWN)).toEqual({
      ok: false,
      problem: 'invalid_reason',
    });
  });
});

describe('applyCorrection', () => {
  it('appends a new correction without changing the existing ones', () => {
    const first = applyCorrection([], { verdictId: 'v-1', classification: 'suspicious' }, '2026-12-07T10:00:00.000Z', sequence('c'));
    expect(first.changed).toBe(true);
    expect(first.corrections).toHaveLength(1);
    expect(first.correction).toEqual({
      id: 'c-1',
      verdictId: 'v-1',
      correctedClassification: 'suspicious',
      correctedAt: '2026-12-07T10:00:00.000Z',
      source: 'user',
    });
  });

  it('does not duplicate a correction that repeats an existing one', () => {
    const first = applyCorrection([], { verdictId: 'v-1', classification: 'spam' }, 't1', sequence('c'));
    const again = applyCorrection(first.corrections, { verdictId: 'v-1', classification: 'spam' }, 't2', sequence('x'));
    expect(again.changed).toBe(false);
    expect(again.corrections).toEqual(first.corrections);
    expect(again.correction.id).toBe('c-1');
  });

  it('keeps the reason in the idempotency key', () => {
    const first = applyCorrection([], { verdictId: 'v-1', classification: 'spam', reasonCode: 'missed_threat' }, 't1', sequence('c'));
    const same = applyCorrection(first.corrections, { verdictId: 'v-1', classification: 'spam', reasonCode: 'missed_threat' }, 't2', sequence('x'));
    const different = applyCorrection(first.corrections, { verdictId: 'v-1', classification: 'spam', reasonCode: 'incorrect_classification' }, 't3', sequence('d'));

    expect(same.changed).toBe(false);
    expect(different.changed).toBe(true);
    expect(different.corrections).toHaveLength(2);
  });

  it('keeps a second, different correction for the same verdict', () => {
    const first = applyCorrection([], { verdictId: 'v-1', classification: 'spam' }, 't1', sequence('c'));
    const second = applyCorrection(first.corrections, { verdictId: 'v-1', classification: 'trusted' }, 't2', sequence('c2'));
    expect(second.changed).toBe(true);
    expect(second.corrections.map((c) => c.correctedClassification)).toEqual(['spam', 'trusted']);
  });

  it('allows reapplying a historical correction after an intervening change (A -> B -> A) while deduping immediate repeat', () => {
    const first = applyCorrection([], { verdictId: 'v-1', classification: 'suspicious', reasonCode: 'missed_threat' }, 't1', sequence('c1'));
    const second = applyCorrection(first.corrections, { verdictId: 'v-1', classification: 'trusted', reasonCode: 'missed_threat' }, 't2', sequence('c2'));
    const otherVerdict = applyCorrection(second.corrections, { verdictId: 'v-2', classification: 'spam', reasonCode: 'missed_threat' }, 't3', sequence('c3'));
    const third = applyCorrection(otherVerdict.corrections, { verdictId: 'v-1', classification: 'suspicious', reasonCode: 'missed_threat' }, 't4', sequence('c4'));
    const immediateRepeat = applyCorrection(third.corrections, { verdictId: 'v-1', classification: 'suspicious', reasonCode: 'missed_threat' }, 't5', sequence('c5'));

    expect(third.changed).toBe(true);
    expect(third.corrections).toHaveLength(4);
    expect(effectiveClassification('v-1', 'probably_safe', third.corrections)).toBe('suspicious');
    expect(immediateRepeat.changed).toBe(false);
    expect(immediateRepeat.corrections).toHaveLength(4);
  });

  it('does not mutate the array it was given', () => {
    const base: VerdictCorrection[] = [];
    applyCorrection(base, { verdictId: 'v-1', classification: 'spam' }, 't1', sequence('c'));
    expect(base).toEqual([]);
  });
});

describe('effectiveClassification', () => {
  it('returns the original classification when there is no correction', () => {
    expect(effectiveClassification('v-1', 'suspicious', [])).toBe('suspicious');
  });

  it('returns the latest correction and never changes the original value', () => {
    const corrections: VerdictCorrection[] = [
      { id: 'a', verdictId: 'v-1', correctedClassification: 'spam', correctedAt: 't1', source: 'user' },
      { id: 'b', verdictId: 'v-1', correctedClassification: 'trusted', correctedAt: 't2', source: 'user' },
    ];
    expect(effectiveClassification('v-1', 'suspicious', corrections)).toBe('trusted');
    expect(effectiveClassification('v-2', 'suspicious', corrections)).toBe('suspicious');
  });

  it('returns undefined when neither the original nor a correction exists', () => {
    expect(effectiveClassification('v-1', undefined, [])).toBeUndefined();
  });
});
