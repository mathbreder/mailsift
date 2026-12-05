import { describe, expect, it } from 'vitest';
import {
  BRAND_REFERENCE_LIMITS,
  compileBrandReference,
  type CompileBrandReferenceOptions,
} from '../../../src/domain/brand/index';
import { lookupPublicSuffix, SYNTHETIC_BRANDS } from './fixtures';

function compile(brands: unknown, options?: { extraAuthorizedDomains?: unknown }) {
  return compileBrandReference(brands, lookupPublicSuffix, options as CompileBrandReferenceOptions | undefined);
}

describe('compileBrandReference — valid input', () => {
  it('compiles a valid catalog-shaped list and indexes authorized hosts by brand id', () => {
    const result = compile(SYNTHETIC_BRANDS);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.authorizedHosts.get('brand.example.test')).toBe('brand');
    expect(result.value.authorizedHosts.get('portal.example.test')).toBe('portal');
    expect(result.value.brands).toHaveLength(2);
  });

  it('accepts a Unicode realDomain and stores its ASCII (Punycode) form', () => {
    const result = compile([{ id: 'portal', keyword: 'portal', realDomains: ['bücher.example.test'] }]);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.authorizedHosts.has('xn--bcher-kva.example.test')).toBe(true);
  });

  it('records extra allowlisted domains with no brand owner', () => {
    const result = compile(SYNTHETIC_BRANDS, { extraAuthorizedDomains: ['partner.example.test'] });
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.authorizedHosts.get('partner.example.test')).toBeNull();
  });

  it('accepts a list of several authorized domains for one brand', () => {
    const result = compile([
      { id: 'brand', keyword: 'brand', realDomains: ['brand.example.test', 'brandx.example.test'] },
    ]);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.authorizedHosts.get('brandx.example.test')).toBe('brand');
  });
});

describe('compileBrandReference — invalid input', () => {
  it.each([
    ['a non-array value', 'brands'],
    ['undefined', undefined],
  ])('rejects %s', (_label, input) => {
    const result = compile(input);
    expect(result.success).toBe(false);
  });

  it('rejects a non-object entry', () => {
    const result = compile([null]);
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.errors).toContain('brands[0] must be an object');
  });

  it('rejects a keyword with characters outside lowercase alphanumerics', () => {
    const result = compile([{ id: 'brand', keyword: 'Brand!', realDomains: ['brand.example.test'] }]);
    expect(result.success).toBe(false);
  });

  it('rejects a keyword shorter than the minimum length', () => {
    const result = compile([{ id: 'brand', keyword: 'ab', realDomains: ['brand.example.test'] }]);
    expect(result.success).toBe(false);
  });

  it('rejects an id that is not a lowercase identifier', () => {
    const result = compile([{ id: 'Bad Id', keyword: 'brand', realDomains: ['brand.example.test'] }]);
    expect(result.success).toBe(false);
  });

  it('rejects duplicated ids', () => {
    const result = compile([
      { id: 'brand', keyword: 'brand', realDomains: ['brand.example.test'] },
      { id: 'brand', keyword: 'brandx', realDomains: ['brand-two.example.test'] },
    ]);
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.errors).toContain('brands[1].id is duplicated');
  });

  it('rejects an empty realDomains list', () => {
    const result = compile([{ id: 'brand', keyword: 'brand', realDomains: [] }]);
    expect(result.success).toBe(false);
  });

  it.each([
    ['a public suffix only', 'test'],
    ['an IPv4 literal', '192.0.2.1'],
    ['a malformed hostname', 'exa..mple.test'],
    ['a non-string value', 42],
  ])('rejects a realDomain that is %s', (_label, domain) => {
    const result = compile([{ id: 'brand', keyword: 'brand', realDomains: [domain] }]);
    expect(result.success).toBe(false);
  });

  it('rejects a hostname owned by two different brands', () => {
    const result = compile([
      { id: 'brand', keyword: 'brand', realDomains: ['brand.example.test'] },
      { id: 'portal', keyword: 'portal', realDomains: ['brand.example.test'] },
    ]);
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.errors).toContain('brands[1].realDomains[0] is already owned by another brand');
  });

  it('rejects an invalid extra allowlisted domain', () => {
    const result = compile(SYNTHETIC_BRANDS, { extraAuthorizedDomains: ['192.0.2.1'] });
    expect(result.success).toBe(false);
  });

  it('rejects more brands than the limit', () => {
    const tooMany = Array.from({ length: BRAND_REFERENCE_LIMITS.maxBrands + 1 }, (_, index) => ({
      id: `brand-${index}`,
      keyword: `brand${index}`,
      realDomains: [`brand${index}.example.test`],
    }));
    const result = compile(tooMany);
    expect(result.success).toBe(false);
  });

  it('reports errors by field path and never echoes the domain names', () => {
    const result = compile([{ id: 'brand', keyword: 'brand', realDomains: ['exa..mple.test'] }]);
    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.errors).toEqual(['brands[0].realDomains[0] must be a hostname with a registrable domain']);
    expect(JSON.stringify(result.errors)).not.toContain('exa..mple');
  });
});
