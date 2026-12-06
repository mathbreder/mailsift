import { describe, expect, it } from 'vitest';
import { assessBrandImpersonation, type BrandImpersonationAssessment } from '../../../src/domain/brand/index';
import { buildReference, lookupPublicSuffix } from './fixtures';

const reference = buildReference([
  { id: 'northbank', keyword: 'northbank', realDomains: ['northbank.test'] },
  { id: 'zenmart', keyword: 'zenmart', realDomains: ['zenmart.test'] },
  { id: 'abc', keyword: 'abc', realDomains: ['abc.test'] },
]);

function assess(hostname: unknown): BrandImpersonationAssessment {
  return assessBrandImpersonation(hostname, reference, lookupPublicSuffix);
}

function codes(result: BrandImpersonationAssessment): string[] {
  return result.signals.map((signal) => signal.code);
}

describe('assessBrandImpersonation — rn/m and compound-label positives', () => {
  it('flags "rn" written for "m" in a protected brand', () => {
    const result = assess('zenrnart.example.net');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'multichar_substitution',
      confidence: 'medium',
      brandId: 'zenmart',
      position: 'subdomain',
    });
  });

  it('flags a digit substitution inside a hyphenated label', () => {
    const result = assess('n0rthbank-login.example.net');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'digit_substitution',
      confidence: 'medium',
      brandId: 'northbank',
      position: 'subdomain',
    });
  });

  it('flags a brand word followed by a hyphenated suffix as brand_compound', () => {
    const result = assess('northbank-secure.example.net');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'brand_compound',
      confidence: 'medium',
      brandId: 'northbank',
      position: 'subdomain',
    });
  });

  it('flags a brand word preceded by a hyphenated prefix as brand_compound', () => {
    const result = assess('secure-zenmart.example.net');
    expect(result.status).toBe('suspicious');
    expect(codes(result)).toContain('brand_compound');
  });

  it('flags a digit substitution in a hyphen part followed by a suffix', () => {
    const result = assess('z3nmart-login.example.net');
    expect(result.status).toBe('suspicious');
    expect(codes(result)).toContain('digit_substitution');
  });

  it('flags a Cyrillic homoglyph as high confidence in a subdomain', () => {
    const result = assess('nоrthbank.example.net');
    expect(result.status).toBe('suspicious');
    expect(result.confidence).toBe('high');
    expect(codes(result)).toContain('homoglyph');
  });

  it('flags a brand word as a subdomain of an unrelated domain', () => {
    const result = assess('northbank.example.net');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'brand_token',
      confidence: 'medium',
      brandId: 'northbank',
      position: 'subdomain',
    });
  });
});

describe('assessBrandImpersonation — rn/m and compound-label negatives', () => {
  it('does not flag an official domain that carries a hyphen', () => {
    expect(assess('northbank.test').status).toBe('authorized');
    expect(assess('login.northbank.test').status).toBe('authorized');
  });

  it('does not flag a brand name buried inside a longer unrelated word', () => {
    const result = assess('mynorthbankstore.example.net');
    expect(result.status).toBe('unrelated');
    expect(result.signals).toEqual([]);
  });

  it('does not flag a hyphenated domain made of common words', () => {
    const result = assess('fast-track.example.net');
    expect(result.status).toBe('unrelated');
    expect(result.signals).toEqual([]);
  });

  it('does not flag a hyphen part that is only close to the brand by two edits', () => {
    const result = assess('northbanking-tips.example.net');
    expect(result.status).toBe('unrelated');
  });

  it('does not use edit distance on a short brand keyword', () => {
    const result = assess('abd.example.net');
    expect(result.status).toBe('unrelated');
    expect(result.signals).toEqual([]);
  });

  it('flags an exact match of a short brand keyword but no near miss', () => {
    expect(assess('abc.example.net').status).toBe('suspicious');
    expect(assess('abx.example.net').status).toBe('unrelated');
  });

  it('does not treat a common word as a rn/m lookalike of a brand', () => {
    const result = assess('garden.example.net');
    expect(result.status).toBe('unrelated');
  });
});

describe('assessBrandImpersonation — compound and rn/m malformed input', () => {
  it.each([
    ['control character in label', 'exa\u0007mple.test'],
    ['NUL character in label', 'ex\u0000mple.test'],
    ['invalid Punycode label', 'xn--zz.example.net'],
    ['label made only of hyphens', '--.example.net'],
  ])('reports %s as not_evaluated', (_label, input) => {
    const result = assess(input);
    expect(result.status).toBe('not_evaluated');
    expect(result.signals).toEqual([]);
  });

  it('handles a compound label with an empty hyphen part without throwing', () => {
    const result = assess('northbank--secure.example.net');
    expect(result.status).toBe('suspicious');
    expect(codes(result)).toContain('brand_compound');
  });

  it('keeps a long compound label bounded by the 63-character limit', () => {
    const result = assess(`northbank-${'x'.repeat(60)}.example.net`);
    expect(result.status).toBe('not_evaluated');
    expect(result.reason).toBe('malformed_label');
  });
});

describe('assessBrandImpersonation — brand signals never produce trusted', () => {
  const positives = [
    'zenrnart.example.net',
    'n0rthbank-login.example.net',
    'northbank-secure.example.net',
    'secure-zenmart.example.net',
    'z3nmart-login.example.net',
    'nоrthbank.example.net',
    'northbank.example.net',
    'northbonk.example.net',
    'acme-northbank.example.net',
  ];

  it.each(positives)('does not return a trusted or authorized status for %s', (input) => {
    const result = assess(input);
    expect(['suspicious', 'weak_signal']).toContain(result.status);
    expect(result.authorizedBy).toBeNull();
    expect(result.status).not.toBe('authorized');
  });

  it('never produces a status outside the documented set', () => {
    const allowed = ['suspicious', 'weak_signal', 'unrelated', 'authorized', 'not_evaluated'];
    for (const input of [...positives, 'garden.example.net', '', 'localhost']) {
      expect(allowed).toContain(assess(input).status);
    }
  });
});
