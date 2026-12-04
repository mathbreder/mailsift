import { describe, expect, it } from 'vitest';
import { normalizeAuthOutcome } from '../../../src/domain/authentication';

describe('normalizeAuthOutcome: valid keywords per mechanism', () => {
  it('maps SPF keywords, including neutral to none and softfail as its own outcome', () => {
    expect(normalizeAuthOutcome('spf', 'pass')).toBe('pass');
    expect(normalizeAuthOutcome('spf', 'fail')).toBe('fail');
    expect(normalizeAuthOutcome('spf', 'softfail')).toBe('softfail');
    expect(normalizeAuthOutcome('spf', 'neutral')).toBe('none');
    expect(normalizeAuthOutcome('spf', 'none')).toBe('none');
  });

  it('maps DKIM keywords', () => {
    expect(normalizeAuthOutcome('dkim', 'pass')).toBe('pass');
    expect(normalizeAuthOutcome('dkim', 'fail')).toBe('fail');
    expect(normalizeAuthOutcome('dkim', 'none')).toBe('none');
  });

  it('maps DMARC keywords, treating bestguesspass as none (no policy asserted)', () => {
    expect(normalizeAuthOutcome('dmarc', 'pass')).toBe('pass');
    expect(normalizeAuthOutcome('dmarc', 'fail')).toBe('fail');
    expect(normalizeAuthOutcome('dmarc', 'none')).toBe('none');
    expect(normalizeAuthOutcome('dmarc', 'bestguesspass')).toBe('none');
  });

  it('ignores case and surrounding whitespace', () => {
    expect(normalizeAuthOutcome('dmarc', ' FAIL ')).toBe('fail');
  });
});

describe('normalizeAuthOutcome: evaluation errors', () => {
  it.each(['spf', 'dkim', 'dmarc'] as const)('reports temperror and permerror for %s as evaluation_error', (mechanism) => {
    expect(normalizeAuthOutcome(mechanism, 'temperror')).toBe('evaluation_error');
    expect(normalizeAuthOutcome(mechanism, 'permerror')).toBe('evaluation_error');
  });
});

describe('normalizeAuthOutcome: keywords invalid for the method are unknown', () => {
  it('rejects a DKIM policy keyword and a DMARC softfail keyword', () => {
    expect(normalizeAuthOutcome('dkim', 'policy')).toBe('unknown');
    expect(normalizeAuthOutcome('dmarc', 'softfail')).toBe('unknown');
  });

  it('rejects empty, unrelated and prototype-property keywords', () => {
    expect(normalizeAuthOutcome('spf', '')).toBe('unknown');
    expect(normalizeAuthOutcome('spf', 'maybe')).toBe('unknown');
    expect(normalizeAuthOutcome('dmarc', 'constructor')).toBe('unknown');
    expect(normalizeAuthOutcome('dmarc', '__proto__')).toBe('unknown');
  });
});
