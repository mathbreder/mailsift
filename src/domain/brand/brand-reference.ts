/**
 * Compiles the protected-brand reference used by brand impersonation checks.
 * The input shape matches the `brands` catalog entries (`id`, `keyword`,
 * `realDomains`) so a validated catalog can be passed in directly. Which
 * brands are protected is a user decision; this module only validates and
 * indexes whatever list it receives.
 *
 * Validation errors name the field path only. They never echo hostnames.
 */

import type { BrandCatalogEntry } from '../catalogs/catalog-schema.js';
import { normalizeHostname } from '../domain/normalize-domain.js';
import type { PublicSuffixLookup } from '../domain/public-suffix.js';

export type ProtectedBrandInput = Pick<BrandCatalogEntry, 'id' | 'keyword' | 'realDomains'>;

export const BRAND_REFERENCE_LIMITS = {
  maxHostnameLength: 253,
  maxBrands: 500,
  maxRealDomainsPerBrand: 50,
  maxAuthorizedHosts: 5000,
  maxIdLength: 64,
  minKeywordLength: 3,
  maxKeywordLength: 63,
  minRegistrableLabelLength: 3,
} as const;

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const KEYWORD_PATTERN = /^[a-z0-9]+$/;

export interface CompiledBrand {
  readonly id: string;
  readonly keyword: string;
  readonly realDomains: readonly string[];
}

export interface RegistrableRule {
  readonly brandId: string;
  readonly label: string;
  readonly registrable: string;
}

export interface BrandReference {
  readonly brands: readonly CompiledBrand[];
  /** ASCII hostname that the owner controls, mapped to its brand id (null for extra allowlist entries). */
  readonly authorizedHosts: ReadonlyMap<string, string | null>;
  /** Second-level label of each protected domain, used to detect a swapped TLD. */
  readonly registrableRules: readonly RegistrableRule[];
}

export type CompileBrandReferenceResult =
  | { readonly success: true; readonly value: BrandReference }
  | { readonly success: false; readonly errors: readonly string[] };

export interface CompileBrandReferenceOptions {
  readonly extraAuthorizedDomains?: readonly string[];
}

interface ParsedHost {
  readonly ascii: string;
  readonly registrable: string;
  readonly label: string;
}

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function failure(errors: string[]): CompileBrandReferenceResult {
  return { success: false, errors };
}

function parseRegistrableHost(value: unknown, lookup: PublicSuffixLookup): ParsedHost | null {
  if (typeof value !== 'string' || value.length > BRAND_REFERENCE_LIMITS.maxHostnameLength) {
    return null;
  }
  const normalized = normalizeHostname(value, lookup);
  if (
    normalized.error !== undefined ||
    normalized.isIp ||
    normalized.registrableDomain === null ||
    normalized.publicSuffix === null
  ) {
    return null;
  }
  const registrable = normalized.registrableDomain;
  const label = registrable.slice(0, registrable.length - normalized.publicSuffix.length - 1);
  return { ascii: normalized.ascii, registrable, label };
}

/**
 * Validates an untrusted list of protected brands and returns an indexed,
 * read-only reference. Reports every problem it finds. Duplicate ids and a
 * hostname owned by two different brands are rejected, because either would
 * make the ownership of an authorized domain ambiguous.
 */
export function compileBrandReference(
  brands: unknown,
  lookup: PublicSuffixLookup,
  options: CompileBrandReferenceOptions = {}
): CompileBrandReferenceResult {
  const { maxBrands, maxRealDomainsPerBrand, maxAuthorizedHosts, maxIdLength, minKeywordLength, maxKeywordLength } =
    BRAND_REFERENCE_LIMITS;

  if (!Array.isArray(brands)) {
    return failure(['brands must be an array']);
  }
  if (brands.length > maxBrands) {
    return failure([`brands must contain at most ${maxBrands} entries`]);
  }

  const errors: string[] = [];
  const compiled: CompiledBrand[] = [];
  const authorizedHosts = new Map<string, string | null>();
  const registrableRules: RegistrableRule[] = [];
  const seenIds = new Set<string>();

  brands.forEach((entry: unknown, index: number) => {
    const path = `brands[${index}]`;
    const errorsBefore = errors.length;

    if (!isRecord(entry)) {
      errors.push(`${path} must be an object`);
      return;
    }

    const { id, keyword, realDomains } = entry;

    if (typeof id !== 'string' || id.length > maxIdLength || !ID_PATTERN.test(id)) {
      errors.push(`${path}.id must be a lowercase identifier`);
    } else if (seenIds.has(id)) {
      errors.push(`${path}.id is duplicated`);
    } else {
      seenIds.add(id);
    }

    if (
      typeof keyword !== 'string' ||
      keyword.length < minKeywordLength ||
      keyword.length > maxKeywordLength ||
      !KEYWORD_PATTERN.test(keyword)
    ) {
      errors.push(
        `${path}.keyword must be ${minKeywordLength} to ${maxKeywordLength} lowercase alphanumeric characters`
      );
    }

    if (!Array.isArray(realDomains) || realDomains.length === 0 || realDomains.length > maxRealDomainsPerBrand) {
      errors.push(`${path}.realDomains must be an array of 1 to ${maxRealDomainsPerBrand} hostnames`);
      return;
    }

    const parsedDomains: ParsedHost[] = [];
    realDomains.forEach((domain: unknown, domainIndex: number) => {
      const parsed = parseRegistrableHost(domain, lookup);
      if (parsed === null) {
        errors.push(`${path}.realDomains[${domainIndex}] must be a hostname with a registrable domain`);
        return;
      }
      const owner = authorizedHosts.get(parsed.ascii);
      if (owner !== undefined && owner !== id) {
        errors.push(`${path}.realDomains[${domainIndex}] is already owned by another brand`);
        return;
      }
      parsedDomains.push(parsed);
    });

    if (errors.length !== errorsBefore || typeof id !== 'string' || typeof keyword !== 'string') {
      return;
    }

    compiled.push({
      id,
      keyword,
      realDomains: parsedDomains.map((parsed) => parsed.ascii),
    });
    for (const parsed of parsedDomains) {
      authorizedHosts.set(parsed.ascii, id);
      if (parsed.label.length >= BRAND_REFERENCE_LIMITS.minRegistrableLabelLength) {
        registrableRules.push({ brandId: id, label: parsed.label, registrable: parsed.registrable });
      }
    }
  });

  const extras = options.extraAuthorizedDomains ?? [];
  if (!Array.isArray(extras) || extras.length > maxAuthorizedHosts) {
    errors.push(`extraAuthorizedDomains must be an array of at most ${maxAuthorizedHosts} hostnames`);
  } else {
    extras.forEach((domain: unknown, index: number) => {
      const parsed = parseRegistrableHost(domain, lookup);
      if (parsed === null) {
        errors.push(`extraAuthorizedDomains[${index}] must be a hostname with a registrable domain`);
        return;
      }
      if (!authorizedHosts.has(parsed.ascii)) {
        authorizedHosts.set(parsed.ascii, null);
      }
    });
  }

  if (authorizedHosts.size > maxAuthorizedHosts) {
    errors.push(`authorized hostnames must not exceed ${maxAuthorizedHosts}`);
  }

  if (errors.length > 0) {
    return failure(errors);
  }

  return {
    success: true,
    value: {
      brands: compiled,
      authorizedHosts,
      registrableRules,
    },
  };
}
