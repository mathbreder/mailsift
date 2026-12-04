/**
 * Schema for the versioned local security reference catalogs stored under
 * `catalogs/` at the repository root. Pure: validates already-parsed JSON and
 * has no I/O, no network and no Thunderbird dependency.
 *
 * Every entry carries provenance (`source`, `license`, `status`,
 * `verifiedAt`). A seed entry taken from repository code has
 * `status: "unverified-seed"` and `verifiedAt: null`; only an entry checked
 * against a real upstream source may use `status: "verified"` with a date.
 */

export const CATALOG_SCHEMA_VERSION = 1 as const;

export const CATALOG_NAMES = ['brands', 'shorteners', 'extensions', 'bilingual-patterns'] as const;
export type CatalogName = (typeof CATALOG_NAMES)[number];

export const CATALOG_ENTRY_STATUSES = ['verified', 'unverified-seed'] as const;
export type CatalogEntryStatus = (typeof CATALOG_ENTRY_STATUSES)[number];

export const CATALOG_GENERATED_FROM = ['repo-seed', 'manual'] as const;
export type CatalogGeneratedFrom = (typeof CATALOG_GENERATED_FROM)[number];

export const CATALOG_LANGUAGES = ['en', 'pt-BR'] as const;
export type CatalogLanguage = (typeof CATALOG_LANGUAGES)[number];

export interface CatalogEntryProvenance {
  readonly id: string;
  readonly source: string;
  readonly license: string;
  readonly status: CatalogEntryStatus;
  readonly verifiedAt: string | null;
}

export interface BrandCatalogEntry extends CatalogEntryProvenance {
  readonly keyword: string;
  readonly realDomains: readonly string[];
}

export interface ShortenerCatalogEntry extends CatalogEntryProvenance {
  readonly domain: string;
}

export interface ExtensionCatalogEntry extends CatalogEntryProvenance {
  readonly extension: string;
}

export interface BilingualPatternCatalogEntry extends CatalogEntryProvenance {
  readonly code: string;
  readonly label: string;
  readonly languages: readonly CatalogLanguage[];
  readonly pattern: string;
  readonly flags: string;
  readonly weight: number;
}

export interface CatalogEntryByName {
  brands: BrandCatalogEntry;
  shorteners: ShortenerCatalogEntry;
  extensions: ExtensionCatalogEntry;
  'bilingual-patterns': BilingualPatternCatalogEntry;
}

export interface CatalogDocument<N extends CatalogName = CatalogName> {
  readonly schemaVersion: typeof CATALOG_SCHEMA_VERSION;
  readonly catalog: N;
  readonly version: string;
  readonly generatedFrom: CatalogGeneratedFrom;
  readonly entries: readonly CatalogEntryByName[N][];
}

export interface CatalogValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
}

type JsonRecord = Record<string, unknown>;

interface PayloadRule {
  readonly keys: readonly string[];
  readonly naturalKey: string;
  readonly check: (entry: JsonRecord, path: string, errors: string[]) => void;
}

const ENVELOPE_KEYS = ['schemaVersion', 'catalog', 'version', 'generatedFrom', 'entries'] as const;
const PROVENANCE_KEYS = ['id', 'source', 'license', 'status', 'verifiedAt'] as const;

const ID_PATTERN = /^[a-z0-9][a-z0-9._-]*$/;
const SEMVER_PATTERN = /^\d+\.\d+\.\d+$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const HOSTNAME_PATTERN = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const BRAND_KEYWORD_PATTERN = /^[a-z0-9]+$/;
const EXTENSION_PATTERN = /^\.[a-z0-9]+$/;
const PATTERN_CODE_PATTERN = /^[a-z][a-z0-9_]*$/;
const REGEX_FLAGS_PATTERN = /^[imsu]*$/;

const MIN_PATTERN_WEIGHT = 1;
const MAX_PATTERN_WEIGHT = 100;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidIsoDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function isHostname(value: unknown): value is string {
  return typeof value === 'string' && HOSTNAME_PATTERN.test(value);
}

function unknownKeys(record: JsonRecord, allowed: readonly string[]): string[] {
  return Object.keys(record).filter((key) => !allowed.includes(key));
}

function checkBrand(entry: JsonRecord, path: string, errors: string[]): void {
  if (typeof entry.keyword !== 'string' || !BRAND_KEYWORD_PATTERN.test(entry.keyword)) {
    errors.push(`${path}.keyword must be a lowercase alphanumeric string`);
  }
  if (!Array.isArray(entry.realDomains) || entry.realDomains.length === 0) {
    errors.push(`${path}.realDomains must be a non-empty array`);
  } else {
    entry.realDomains.forEach((domain, index) => {
      if (!isHostname(domain)) {
        errors.push(`${path}.realDomains[${index}] must be a lowercase hostname`);
      }
    });
  }
}

function checkShortener(entry: JsonRecord, path: string, errors: string[]): void {
  if (!isHostname(entry.domain)) {
    errors.push(`${path}.domain must be a lowercase hostname`);
  }
}

function checkExtension(entry: JsonRecord, path: string, errors: string[]): void {
  if (typeof entry.extension !== 'string' || !EXTENSION_PATTERN.test(entry.extension)) {
    errors.push(`${path}.extension must be a dot-prefixed lowercase extension such as ".exe"`);
  }
}

function checkBilingualPattern(entry: JsonRecord, path: string, errors: string[]): void {
  if (typeof entry.code !== 'string' || !PATTERN_CODE_PATTERN.test(entry.code)) {
    errors.push(`${path}.code must be a lowercase snake_case identifier`);
  }
  if (!isNonEmptyString(entry.label)) {
    errors.push(`${path}.label must be a non-empty string`);
  }
  if (
    !Array.isArray(entry.languages) ||
    entry.languages.length === 0 ||
    !entry.languages.every((language) => (CATALOG_LANGUAGES as readonly unknown[]).includes(language)) ||
    new Set(entry.languages).size !== entry.languages.length
  ) {
    errors.push(`${path}.languages must be a non-empty array of unique values from ${CATALOG_LANGUAGES.join(', ')}`);
  }
  if (typeof entry.flags !== 'string' || !REGEX_FLAGS_PATTERN.test(entry.flags)) {
    errors.push(`${path}.flags must contain only the regex flags i, m, s or u`);
  }
  if (!isNonEmptyString(entry.pattern)) {
    errors.push(`${path}.pattern must be a non-empty string`);
  } else if (typeof entry.flags === 'string' && REGEX_FLAGS_PATTERN.test(entry.flags)) {
    try {
      new RegExp(entry.pattern, entry.flags);
    } catch {
      errors.push(`${path}.pattern is not a valid regular expression with flags "${entry.flags}"`);
    }
  }
  if (
    typeof entry.weight !== 'number' ||
    !Number.isInteger(entry.weight) ||
    entry.weight < MIN_PATTERN_WEIGHT ||
    entry.weight > MAX_PATTERN_WEIGHT
  ) {
    errors.push(`${path}.weight must be an integer between ${MIN_PATTERN_WEIGHT} and ${MAX_PATTERN_WEIGHT}`);
  }
}

const PAYLOAD_RULES: { readonly [N in CatalogName]: PayloadRule } = {
  brands: {
    keys: ['keyword', 'realDomains'],
    naturalKey: 'keyword',
    check: checkBrand,
  },
  shorteners: {
    keys: ['domain'],
    naturalKey: 'domain',
    check: checkShortener,
  },
  extensions: {
    keys: ['extension'],
    naturalKey: 'extension',
    check: checkExtension,
  },
  'bilingual-patterns': {
    keys: ['code', 'label', 'languages', 'pattern', 'flags', 'weight'],
    naturalKey: 'code',
    check: checkBilingualPattern,
  },
};

function checkProvenance(entry: JsonRecord, path: string, errors: string[]): void {
  if (typeof entry.id !== 'string' || !ID_PATTERN.test(entry.id)) {
    errors.push(`${path}.id must match ${ID_PATTERN.source}`);
  }
  if (!isNonEmptyString(entry.source)) {
    errors.push(`${path}.source must be a non-empty string (file path, URL, or the entry's origin)`);
  }
  if (!isNonEmptyString(entry.license)) {
    errors.push(`${path}.license must be a non-empty string`);
  }

  const status = entry.status;
  if (!(CATALOG_ENTRY_STATUSES as readonly unknown[]).includes(status)) {
    errors.push(`${path}.status "${String(status)}" must be one of ${CATALOG_ENTRY_STATUSES.join(', ')}`);
    return;
  }

  if (!('verifiedAt' in entry)) {
    errors.push(`${path}.verifiedAt is required (use null for unverified entries)`);
    return;
  }

  if (status === 'verified') {
    if (typeof entry.verifiedAt !== 'string' || !isValidIsoDate(entry.verifiedAt)) {
      errors.push(`${path}.verifiedAt must be a real calendar date (YYYY-MM-DD) when status is "verified"`);
    }
  } else if (entry.verifiedAt !== null) {
    errors.push(`${path}.verifiedAt must be null when status is "unverified-seed"`);
  }
}

/**
 * Validates an untrusted, already-parsed catalog document. Reports every
 * problem it finds and never coerces values. The payload rules are selected
 * by the document's own `catalog` field, so a document cannot be validated
 * against the wrong rules by its caller.
 */
export function validateCatalog(json: unknown): CatalogValidationResult {
  if (!isRecord(json)) {
    return { ok: false, errors: ['catalog must be a non-null object'] };
  }

  const errors: string[] = [];

  for (const key of unknownKeys(json, ENVELOPE_KEYS)) {
    errors.push(`unknown top-level key "${key}"`);
  }

  if (json.schemaVersion !== CATALOG_SCHEMA_VERSION) {
    errors.push(`schemaVersion must be ${CATALOG_SCHEMA_VERSION}`);
  }

  const catalog = json.catalog;
  const knownCatalog = (CATALOG_NAMES as readonly unknown[]).includes(catalog);
  if (!knownCatalog) {
    errors.push(`catalog "${String(catalog)}" must be one of ${CATALOG_NAMES.join(', ')}`);
  }

  if (typeof json.version !== 'string' || !SEMVER_PATTERN.test(json.version)) {
    errors.push('version must be a semantic version string such as "1.0.0"');
  }

  if (!(CATALOG_GENERATED_FROM as readonly unknown[]).includes(json.generatedFrom)) {
    errors.push(
      `generatedFrom "${String(json.generatedFrom)}" must be one of ${CATALOG_GENERATED_FROM.join(', ')}`
    );
  }

  if (!Array.isArray(json.entries)) {
    errors.push('entries must be an array');
    return { ok: false, errors };
  }
  if (json.entries.length === 0) {
    errors.push('entries must not be empty');
  }

  const rule = knownCatalog ? PAYLOAD_RULES[catalog as CatalogName] : undefined;
  const seenIds = new Set<unknown>();
  const seenKeys = new Set<unknown>();

  json.entries.forEach((rawEntry: unknown, index: number) => {
    const path = `entries[${index}]`;
    if (!isRecord(rawEntry)) {
      errors.push(`${path} must be a non-null object`);
      return;
    }

    const allowedKeys = [...PROVENANCE_KEYS, ...(rule?.keys ?? [])];
    for (const key of unknownKeys(rawEntry, allowedKeys)) {
      errors.push(`${path} has unknown key "${key}"`);
    }

    checkProvenance(rawEntry, path, errors);

    if (typeof rawEntry.id === 'string') {
      if (seenIds.has(rawEntry.id)) {
        errors.push(`${path}.id "${rawEntry.id}" is duplicated`);
      }
      seenIds.add(rawEntry.id);
    }

    if (rule) {
      rule.check(rawEntry, path, errors);
      const key = rawEntry[rule.naturalKey];
      if (key !== undefined) {
        if (seenKeys.has(key)) {
          errors.push(`${path}.${rule.naturalKey} "${String(key)}" is duplicated`);
        }
        seenKeys.add(key);
      }
    }
  });

  return { ok: errors.length === 0, errors };
}
