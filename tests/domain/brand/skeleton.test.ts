import { describe, expect, it } from 'vitest';
import {
  foldAccents,
  foldConfusables,
  foldDigitLookalikes,
  foldRnToM,
  hasConfusableCharacter,
  isMixedLatinAndCyrillicOrGreek,
} from '../../../src/domain/brand/index';

describe('foldConfusables', () => {
  it('maps a Cyrillic look-alike to its Latin counterpart', () => {
    expect(foldConfusables('brаnd')).toBe('brand');
  });

  it('maps a Greek look-alike to its Latin counterpart', () => {
    expect(foldConfusables('pοrtal')).toBe('portal');
  });

  it('leaves characters outside the table unchanged', () => {
    expect(foldConfusables('bücher')).toBe('bücher');
  });

  it('reports whether a label contains a confusable character', () => {
    expect(hasConfusableCharacter('brаnd')).toBe(true);
    expect(hasConfusableCharacter('brand')).toBe(false);
  });
});

describe('foldDigitLookalikes', () => {
  it('maps digits used in place of letters', () => {
    expect(foldDigitLookalikes('p0rtal')).toBe('portal');
    expect(foldDigitLookalikes('br4nd')).toBe('br4nd');
  });
});

describe('foldAccents', () => {
  it('removes diacritics through canonical decomposition', () => {
    expect(foldAccents('brând')).toBe('brand');
  });
});

describe('isMixedLatinAndCyrillicOrGreek', () => {
  it('flags a label that mixes Latin with Cyrillic letters', () => {
    expect(isMixedLatinAndCyrillicOrGreek('bankа')).toBe(true);
  });

  it('does not flag a single-script non-Latin label', () => {
    expect(isMixedLatinAndCyrillicOrGreek('яндекс')).toBe(false);
  });

  it('does not flag a single-script Latin label', () => {
    expect(isMixedLatinAndCyrillicOrGreek('bank')).toBe(false);
  });
});

describe('foldRnToM', () => {
  it('maps "rn" to "m"', () => {
    expect(foldRnToM('arnazon')).toBe('amazon');
  });

  it('leaves a label without "rn" unchanged', () => {
    expect(foldRnToM('amazon')).toBe('amazon');
  });

  it('does not fold "vv" to "w"', () => {
    expect(foldRnToM('vvebmail')).toBe('vvebmail');
  });
});
