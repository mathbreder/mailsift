import { describe, expect, it } from 'vitest';
import { assessBrandImpersonation } from '../../../src/domain/brand/index';
import { buildReference, lookupPublicSuffix, MULTI_DOMAIN_BRANDS, SYNTHETIC_BRANDS } from './fixtures';

const reference = buildReference();
const multiReference = buildReference(MULTI_DOMAIN_BRANDS);
const SYNTHETIC_EXTRA_BRANDS = SYNTHETIC_BRANDS.slice(0, 1);

function assess(hostname: unknown, ref = reference) {
  return assessBrandImpersonation(hostname, ref, lookupPublicSuffix);
}

describe('assessBrandImpersonation — positive similarity (suspicious)', () => {
  it('flags an edit-distance typosquat in the subdomain position', () => {
    const result = assess('brandx.example.test');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'typosquat',
      confidence: 'medium',
      brandId: 'brand',
      position: 'subdomain',
    });
  });

  it('flags a transposition typosquat', () => {
    const result = assess('bradn.example.test');
    expect(result.status).toBe('suspicious');
    expect(result.signals.map((signal) => signal.code)).toContain('typosquat');
  });

  it('flags a Cyrillic homoglyph as high confidence', () => {
    const result = assess('brаnd.example.test');
    expect(result.status).toBe('suspicious');
    expect(result.confidence).toBe('high');
    expect(result.signals).toContainEqual({
      code: 'homoglyph',
      confidence: 'high',
      brandId: 'brand',
      position: 'subdomain',
    });
  });

  it('flags a Greek homoglyph as high confidence', () => {
    const result = assess('pοrtal.example.test');
    expect(result.status).toBe('suspicious');
    expect(result.confidence).toBe('high');
    expect(result.signals.some((signal) => signal.code === 'homoglyph' && signal.brandId === 'portal')).toBe(true);
  });

  it('flags a digit substitution for a letter', () => {
    const result = assess('p0rtal.example.test');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'digit_substitution',
      confidence: 'medium',
      brandId: 'portal',
      position: 'subdomain',
    });
  });

  it('flags an accent variant of the brand keyword', () => {
    const result = assess('brând.example.test');
    expect(result.status).toBe('suspicious');
    expect(result.signals.some((signal) => signal.code === 'accent_variant')).toBe(true);
  });

  it('flags a brand keyword in a subdomain of an unrelated domain', () => {
    const result = assess('brand.evil.test');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'brand_token',
      confidence: 'medium',
      brandId: 'brand',
      position: 'subdomain',
    });
  });

  it('flags the brand keyword under a swapped TLD of an authorized domain', () => {
    const result = assess('shop.example.invalid');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'tld_swap',
      confidence: 'medium',
      brandId: 'brand',
      position: 'registrable',
    });
  });

  it('flags a mixed Latin and Cyrillic label even without a keyword match', () => {
    const result = assess('bankа.example.test');
    expect(result.status).toBe('suspicious');
    expect(result.signals.some((signal) => signal.code === 'mixed_script' && signal.brandId === null)).toBe(true);
  });
});

describe('assessBrandImpersonation — negatives (unrelated)', () => {
  it('reports an unrelated domain as unrelated, not as not_evaluated', () => {
    const result = assess('mail.unrelated.test');
    expect(result.status).toBe('unrelated');
    expect(result.reason).toBeNull();
    expect(result.signals).toEqual([]);
  });

  it('does not flag a near-miss that is two edits away', () => {
    const result = assess('bank.example.test');
    expect(result.status).toBe('unrelated');
  });

  it('does not flag a domain that shares only the registrable domain with an authorized host', () => {
    const result = assess('shop.example.test');
    expect(result.status).toBe('unrelated');
  });
});

describe('assessBrandImpersonation — authorized domains', () => {
  it('treats an authorized host as authorized with its brand id', () => {
    const result = assess('brand.example.test');
    expect(result.status).toBe('authorized');
    expect(result.authorizedBy).toBe('brand');
    expect(result.signals).toEqual([]);
  });

  it('treats a subdomain of an authorized host as authorized', () => {
    const result = assess('shop.brand.example.test');
    expect(result.status).toBe('authorized');
    expect(result.authorizedBy).toBe('brand');
  });

  it('authorizes every realDomain of a brand, not only the first one', () => {
    expect(assess('brandx.example.test', multiReference).status).toBe('authorized');
    expect(assess('portal.example.test', multiReference).status).toBe('authorized');
  });

  it('does not flag a typosquat-looking host when it is an authorized domain', () => {
    const result = assess('brandx.example.test', multiReference);
    expect(result.status).toBe('authorized');
    expect(result.signals).toEqual([]);
  });

  it('does not treat a host that merely contains an authorized name as authorized', () => {
    const result = assess('brand.example.test.evil.test');
    expect(result.status).not.toBe('authorized');
  });

  it('authorizes an extra allowlisted domain with no brand owner', () => {
    const withExtra = buildReference(SYNTHETIC_EXTRA_BRANDS, { extraAuthorizedDomains: ['partner.example.test'] });
    const result = assess('partner.example.test', withExtra);
    expect(result.status).toBe('authorized');
    expect(result.authorizedBy).toBeNull();
  });
});

describe('assessBrandImpersonation — legitimate IDN and Punycode', () => {
  it('does not alert on a legitimate single-script Unicode IDN that matches nothing', () => {
    const result = assess('яндекс.example.test');
    expect(result.status).toBe('weak_signal');
    expect(result.status).not.toBe('suspicious');
    expect(result.signals.every((signal) => signal.confidence === 'low')).toBe(true);
  });

  it('demotes an isolated Punycode label to a low confidence signal', () => {
    const result = assess('xn--bcher-kva.example.test');
    expect(result.status).toBe('weak_signal');
    expect(result.confidence).toBe('low');
    expect(result.signals).toEqual([
      { code: 'punycode_label', confidence: 'low', brandId: null, position: 'subdomain' },
    ]);
  });

  it('accepts a Unicode IDN with the same meaning as its Punycode form', () => {
    const result = assess('bücher.example.test');
    expect(result.status).toBe('weak_signal');
    expect(result.confidence).toBe('low');
  });

  it('treats an authorized IDN as authorized, not as a signal', () => {
    const result = assess('bücher.example.test', multiReference);
    expect(result.status).toBe('authorized');
    expect(result.authorizedBy).toBe('portal');
  });

  it('keeps Punycode at low confidence when a real similarity signal is also present', () => {
    const result = assess('brandx.xn--bcher-kva.example.test');
    expect(result.status).toBe('suspicious');
    expect(result.signals).toContainEqual({
      code: 'punycode_label',
      confidence: 'low',
      brandId: null,
      position: 'subdomain',
    });
    expect(result.signals.some((signal) => signal.code === 'typosquat')).toBe(true);
  });
});

describe('assessBrandImpersonation — malformed and not evaluated input', () => {
  it.each([
    ['undefined', undefined, 'empty_input'],
    ['null', null, 'empty_input'],
    ['empty string', '', 'empty_input'],
    ['whitespace only', '   ', 'empty_input'],
    ['non-string value', 42, 'malformed_hostname'],
    ['empty label', 'exa..mple.test', 'malformed_hostname'],
    ['leading hyphen label', '-bad.example.test', 'malformed_label'],
    ['underscore in label', 'bad_label.example.test', 'malformed_label'],
    ['label over 63 characters', `${'a'.repeat(64)}.example.test`, 'malformed_label'],
    ['hostname over 253 characters', 'a'.repeat(254), 'too_long'],
    ['port suffix', 'bank.example.test:443', 'malformed_hostname'],
    ['single label', 'localhost', 'no_registrable_domain'],
    ['IPv4 literal', '203.0.113.7', 'ip_literal'],
  ])('reports %s as not_evaluated (%s)', (_label, input, reason) => {
    const result = assess(input);
    expect(result.status).toBe('not_evaluated');
    expect(result.reason).toBe(reason);
    expect(result.signals).toEqual([]);
  });

  it('never reports malformed input as unrelated', () => {
    expect(assess('').status).not.toBe('unrelated');
    expect(assess(undefined).status).not.toBe('unrelated');
  });
});

describe('assessBrandImpersonation — determinism', () => {
  it('returns the same assessment for the same input', () => {
    expect(assess('brandx.example.test')).toEqual(assess('brandx.example.test'));
  });
});
