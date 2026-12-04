import { describe, expect, it } from 'vitest';
import { loadCatalog } from '../../../src/domain/catalogs/loader';

type Json = Record<string, unknown>;

function brandsDoc(): Json {
  return {
    schemaVersion: 1,
    catalog: 'brands',
    version: '1.0.0',
    generatedFrom: 'repo-seed',
    entries: [
      {
        id: 'paypal',
        keyword: 'paypal',
        realDomains: ['paypal.com'],
        source: 'src/domain/security-signal-detector.ts',
        license: 'MIT',
        status: 'unverified-seed',
        verifiedAt: null,
      },
    ],
  };
}

describe('loadCatalog', () => {
  it('returns a frozen document at every level', () => {
    const result = loadCatalog('brands', brandsDoc());
    expect(result.success).toBe(true);
    if (!result.success) return;

    const doc = result.value;
    expect(Object.isFrozen(doc)).toBe(true);
    expect(Object.isFrozen(doc.entries)).toBe(true);
    expect(Object.isFrozen(doc.entries[0])).toBe(true);
    expect(Object.isFrozen(doc.entries[0].realDomains)).toBe(true);
  });

  it('rejects mutation of the returned document at runtime', () => {
    const result = loadCatalog('brands', brandsDoc());
    if (!result.success) throw new Error('expected a valid catalog');

    expect(() => {
      (result.value.entries as unknown as Json[]).push({});
    }).toThrow(TypeError);
    expect(() => {
      (result.value as unknown as Json).version = '9.9.9';
    }).toThrow(TypeError);
    expect(() => {
      (result.value.entries[0].realDomains as unknown as string[]).push('evil.example');
    }).toThrow(TypeError);
  });

  it('returns values equal to the input without sharing references', () => {
    const input = brandsDoc();
    const result = loadCatalog('brands', input);
    if (!result.success) throw new Error('expected a valid catalog');

    expect(result.value).toEqual(input);
    expect(result.value.entries).not.toBe(input.entries);
    expect(Object.isFrozen(input)).toBe(false);
    expect(Object.isFrozen((input.entries as Json[])[0])).toBe(false);
  });

  it('fails with every validation error for an invalid document', () => {
    const input = brandsDoc();
    delete (input.entries as Json[])[0].source;
    const result = loadCatalog('brands', input);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.errors.some((error) => error.includes('source'))).toBe(true);
  });

  it('fails when the document is for a different catalog than requested', () => {
    const result = loadCatalog('shorteners', brandsDoc());

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.errors).toEqual(['catalog name mismatch: expected "shorteners", found "brands"']);
  });

  it('fails for non-object input without throwing', () => {
    expect(loadCatalog('brands', undefined).success).toBe(false);
    expect(loadCatalog('brands', 'brands').success).toBe(false);
  });
});
