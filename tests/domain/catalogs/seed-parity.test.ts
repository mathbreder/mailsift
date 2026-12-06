import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { CATALOG_NAMES, type CatalogName } from '../../../src/domain/catalogs/catalog-schema';
import { loadCatalog } from '../../../src/domain/catalogs/loader';
import {
  CONTENT_PATTERNS,
  DANGEROUS_EXTENSIONS,
  KNOWN_BRANDS,
} from '../../../src/domain/security-signal-detector';
import { SHORTENER_REGISTRABLE_DOMAINS } from '../../../src/domain/url-risk/reference-lists';

const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

function readCatalog<N extends CatalogName>(name: N) {
  const json = JSON.parse(readFileSync(join(repoRoot, 'catalogs', `${name}.json`), 'utf8')) as unknown;
  const result = loadCatalog(name, json);
  if (!result.success) {
    throw new Error(`catalogs/${name}.json failed validation:\n${result.errors.join('\n')}`);
  }
  return result.value;
}

describe('seed catalogs match the data hard-coded in the detectors', () => {
  it.each(CATALOG_NAMES)('catalogs/%s.json loads through the loader', (name) => {
    expect(() => readCatalog(name)).not.toThrow();
  });

  it('brands catalog mirrors KNOWN_BRANDS in order', () => {
    const catalog = readCatalog('brands');
    expect(catalog.entries.map((entry) => ({ keyword: entry.keyword, realDomains: [...entry.realDomains] })))
      .toEqual(KNOWN_BRANDS.map((brand) => ({ keyword: brand.keyword, realDomains: [...brand.realDomains] })));
  });

  it('shorteners catalog mirrors SHORTENER_REGISTRABLE_DOMAINS in order', () => {
    const catalog = readCatalog('shorteners');
    expect(catalog.entries.map((entry) => entry.domain)).toEqual([...SHORTENER_REGISTRABLE_DOMAINS]);
  });

  it('extensions catalog mirrors DANGEROUS_EXTENSIONS in order', () => {
    const catalog = readCatalog('extensions');
    expect(catalog.entries.map((entry) => entry.extension)).toEqual([...DANGEROUS_EXTENSIONS]);
  });

  it('bilingual-patterns catalog mirrors CONTENT_PATTERNS, including compiled regex source and flags', () => {
    const catalog = readCatalog('bilingual-patterns');
    const fromCode = CONTENT_PATTERNS.map((pattern) => ({
      code: pattern.code,
      label: pattern.label,
      weight: pattern.weight,
      pattern: pattern.regex.source,
      flags: pattern.regex.flags,
    }));
    const fromCatalog = catalog.entries.map((entry) => ({
      code: entry.code,
      label: entry.label,
      weight: entry.weight,
      pattern: entry.pattern,
      flags: entry.flags,
    }));

    expect(fromCatalog).toEqual(fromCode);
    catalog.entries.forEach((entry, index) => {
      expect(new RegExp(entry.pattern, entry.flags).source).toBe(CONTENT_PATTERNS[index].regex.source);
    });
  });

  it('every seed entry names a source file that exists in the repository', () => {
    for (const name of CATALOG_NAMES) {
      const catalog = readCatalog(name);
      for (const entry of catalog.entries) {
        if (entry.status === 'unverified-seed') {
          expect(entry.verifiedAt, `${name}:${entry.id}`).toBeNull();
          expect(existsSync(join(repoRoot, entry.source)), `${name}:${entry.id} -> ${entry.source}`).toBe(true);
        }
      }
    }
  });
});
