import { describe, expect, it } from 'vitest';
import { validateCatalog } from '../../../src/domain/catalogs/catalog-schema';

type Json = Record<string, unknown>;

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function seedBrandEntry(overrides: Json = {}): Json {
  return {
    id: 'paypal',
    keyword: 'paypal',
    realDomains: ['paypal.com'],
    source: 'src/domain/security-signal-detector.ts',
    license: 'MIT',
    status: 'unverified-seed',
    verifiedAt: null,
    ...overrides,
  };
}

function brandsDoc(entries: Json[] = [seedBrandEntry()], overrides: Json = {}): Json {
  return {
    schemaVersion: 1,
    catalog: 'brands',
    version: '1.0.0',
    generatedFrom: 'repo-seed',
    entries,
    ...overrides,
  };
}

function patternEntry(overrides: Json = {}): Json {
  return {
    id: 'urgent_account_threat',
    code: 'urgent_account_threat',
    label: 'Ameaça de bloqueio de conta',
    languages: ['pt-BR', 'en'],
    pattern: '\\b(account\\s+will\\s+be\\s+(suspended|blocked|locked))\\b',
    flags: 'i',
    weight: 20,
    source: 'src/domain/security-signal-detector.ts',
    license: 'MIT',
    status: 'unverified-seed',
    verifiedAt: null,
    ...overrides,
  };
}

function expectRejected(input: unknown, errorFragment: string): void {
  const result = validateCatalog(input);
  expect(result.ok).toBe(false);
  expect(result.errors.some((error) => error.includes(errorFragment))).toBe(true);
}

describe('catalog schema: valid documents', () => {
  it('accepts a seed brands document', () => {
    expect(validateCatalog(brandsDoc())).toEqual({ ok: true, errors: [] });
  });

  it('accepts a verified entry with a real calendar date', () => {
    const doc = brandsDoc([
      seedBrandEntry({
        status: 'verified',
        verifiedAt: '2026-11-30',
        source: 'https://example.invalid/brand-list',
      }),
    ]);
    expect(validateCatalog(doc).ok).toBe(true);
  });

  it('accepts a shorteners, extensions and bilingual-patterns document', () => {
    const shorteners = {
      schemaVersion: 1,
      catalog: 'shorteners',
      version: '1.0.0',
      generatedFrom: 'repo-seed',
      entries: [
        {
          id: 'bit.ly',
          domain: 'bit.ly',
          source: 'src/domain/security-signal-detector.ts',
          license: 'MIT',
          status: 'unverified-seed',
          verifiedAt: null,
        },
      ],
    };
    const extensions = {
      schemaVersion: 1,
      catalog: 'extensions',
      version: '1.0.0',
      generatedFrom: 'repo-seed',
      entries: [
        {
          id: 'exe',
          extension: '.exe',
          source: 'src/domain/security-signal-detector.ts',
          license: 'MIT',
          status: 'unverified-seed',
          verifiedAt: null,
        },
      ],
    };
    const patterns = {
      schemaVersion: 1,
      catalog: 'bilingual-patterns',
      version: '1.0.0',
      generatedFrom: 'repo-seed',
      entries: [patternEntry()],
    };

    expect(validateCatalog(shorteners).ok).toBe(true);
    expect(validateCatalog(extensions).ok).toBe(true);
    expect(validateCatalog(patterns).ok).toBe(true);
  });
});

describe('catalog schema: missing required fields', () => {
  const envelopeKeys = ['schemaVersion', 'catalog', 'version', 'generatedFrom', 'entries'];
  const provenanceKeys = ['id', 'source', 'license', 'status', 'verifiedAt'];

  it.each(envelopeKeys)('rejects a document without top-level "%s"', (key) => {
    const doc = brandsDoc();
    delete doc[key];
    expect(validateCatalog(doc).ok).toBe(false);
  });

  it.each(provenanceKeys)('rejects an entry without "%s"', (key) => {
    const entry = seedBrandEntry();
    delete entry[key];
    expect(validateCatalog(brandsDoc([entry])).ok).toBe(false);
  });

  it('rejects a brand entry without its keyword or realDomains', () => {
    const withoutKeyword = seedBrandEntry();
    delete withoutKeyword.keyword;
    expectRejected(brandsDoc([withoutKeyword]), 'keyword');

    const withoutDomains = seedBrandEntry();
    delete withoutDomains.realDomains;
    expectRejected(brandsDoc([withoutDomains]), 'realDomains');
  });

  it('rejects a blank source or license', () => {
    expectRejected(brandsDoc([seedBrandEntry({ source: '   ' })]), 'source');
    expectRejected(brandsDoc([seedBrandEntry({ license: '' })]), 'license');
  });
});

describe('catalog schema: status and provenance', () => {
  it('rejects an unknown status value', () => {
    expectRejected(brandsDoc([seedBrandEntry({ status: 'draft' })]), 'status "draft"');
  });

  it('rejects verified status without a verification date', () => {
    expectRejected(
      brandsDoc([seedBrandEntry({ status: 'verified', verifiedAt: null })]),
      'verifiedAt must be a real calendar date'
    );
  });

  it('rejects verified status with an impossible calendar date', () => {
    expectRejected(
      brandsDoc([seedBrandEntry({ status: 'verified', verifiedAt: '2026-02-30' })]),
      'verifiedAt must be a real calendar date'
    );
  });

  it('rejects a seed entry that claims a verification date', () => {
    expectRejected(
      brandsDoc([seedBrandEntry({ status: 'unverified-seed', verifiedAt: '2026-11-30' })]),
      'must be null when status is "unverified-seed"'
    );
  });
});

describe('catalog schema: entries array', () => {
  it('rejects an empty entries array', () => {
    expectRejected(brandsDoc([]), 'entries must not be empty');
  });

  it('rejects entries that are not an array', () => {
    expectRejected(brandsDoc([], { entries: 'nope' }), 'entries must be an array');
  });

  it('rejects an entry that is not an object', () => {
    expectRejected(brandsDoc([null as unknown as Json]), 'entries[0] must be a non-null object');
  });

  it('rejects duplicate ids and duplicate natural keys', () => {
    expectRejected(
      brandsDoc([seedBrandEntry(), seedBrandEntry({ keyword: 'other' })]),
      'entries[1].id "paypal" is duplicated'
    );
    expectRejected(
      brandsDoc([seedBrandEntry(), seedBrandEntry({ id: 'paypal-2' })]),
      'entries[1].keyword "paypal" is duplicated'
    );
  });
});

describe('catalog schema: envelope checks', () => {
  it('rejects an unsupported schemaVersion', () => {
    expectRejected(brandsDoc([seedBrandEntry()], { schemaVersion: 2 }), 'schemaVersion must be 1');
  });

  it('rejects an unknown catalog name', () => {
    expectRejected(brandsDoc([seedBrandEntry()], { catalog: 'domains' }), 'catalog "domains"');
  });

  it('rejects a version that is not semver', () => {
    expectRejected(brandsDoc([seedBrandEntry()], { version: 'v1' }), 'semantic version');
  });

  it('rejects an unknown generatedFrom value', () => {
    expectRejected(brandsDoc([seedBrandEntry()], { generatedFrom: 'network' }), 'generatedFrom');
  });

  it('rejects unknown top-level and entry keys', () => {
    expectRejected(brandsDoc([seedBrandEntry()], { license: 'MIT' }), 'unknown top-level key "license"');
    expectRejected(
      brandsDoc([seedBrandEntry({ verified_at: '2026-11-30' })]),
      'unknown key "verified_at"'
    );
  });
});

describe('catalog schema: malformed payloads', () => {
  it('rejects non-object and array roots', () => {
    expect(validateCatalog(null).ok).toBe(false);
    expect(validateCatalog('catalog').ok).toBe(false);
    expect(validateCatalog([brandsDoc()]).ok).toBe(false);
  });

  it('rejects malformed hostnames in brands and shorteners', () => {
    expectRejected(brandsDoc([seedBrandEntry({ realDomains: ['not a host'] })]), 'lowercase hostname');
    expectRejected(brandsDoc([seedBrandEntry({ realDomains: [] })]), 'non-empty array');
    expectRejected(
      brandsDoc([seedBrandEntry({ keyword: 'Pay Pal' })]),
      'lowercase alphanumeric'
    );
  });

  it('rejects an extension without a leading dot', () => {
    const doc = {
      schemaVersion: 1,
      catalog: 'extensions',
      version: '1.0.0',
      generatedFrom: 'repo-seed',
      entries: [
        {
          id: 'exe',
          extension: 'exe',
          source: 'src/domain/security-signal-detector.ts',
          license: 'MIT',
          status: 'unverified-seed',
          verifiedAt: null,
        },
      ],
    };
    expectRejected(doc, 'dot-prefixed');
  });

  it('rejects a bilingual pattern that does not compile', () => {
    const doc = {
      schemaVersion: 1,
      catalog: 'bilingual-patterns',
      version: '1.0.0',
      generatedFrom: 'repo-seed',
      entries: [patternEntry({ pattern: '(unclosed' })],
    };
    expectRejected(doc, 'not a valid regular expression');
  });

  it('rejects stateful regex flags such as g and y', () => {
    const doc = {
      schemaVersion: 1,
      catalog: 'bilingual-patterns',
      version: '1.0.0',
      generatedFrom: 'repo-seed',
      entries: [patternEntry({ flags: 'gi' })],
    };
    expectRejected(doc, 'flags must contain only');
  });

  it('rejects out-of-range weights and unknown languages', () => {
    const base = {
      schemaVersion: 1,
      catalog: 'bilingual-patterns',
      version: '1.0.0',
      generatedFrom: 'repo-seed',
    };
    expectRejected({ ...base, entries: [patternEntry({ weight: 0 })] }, 'weight must be an integer');
    expectRejected({ ...base, entries: [patternEntry({ weight: 12.5 })] }, 'weight must be an integer');
    expectRejected({ ...base, entries: [patternEntry({ languages: ['fr'] })] }, 'languages must be');
  });

  it('does not mutate its input', () => {
    const doc = clone(brandsDoc());
    const snapshot = clone(doc);
    validateCatalog(doc);
    expect(doc).toEqual(snapshot);
  });
});
