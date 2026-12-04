/**
 * Loader for the local security reference catalogs. The scanner must read
 * catalogs only through `loadCatalog`: it validates the parsed document
 * against the schema and returns a deep-frozen copy, so detectors cannot
 * mutate shared reference data at runtime and the caller's input is left
 * untouched.
 *
 * Reading the JSON files from disk is the caller's job (infrastructure), not
 * this module's; this module stays pure.
 */

import {
  validateCatalog,
  type CatalogDocument,
  type CatalogName,
} from './catalog-schema.js';

export type LoadCatalogResult<N extends CatalogName> =
  | { success: true; value: Readonly<CatalogDocument<N>> }
  | { success: false; errors: readonly string[] };

function deepFreeze<T>(value: T): T {
  if (Array.isArray(value)) {
    return Object.freeze(value.map((item) => deepFreeze(item))) as unknown as T;
  }
  if (typeof value === 'object' && value !== null) {
    const copy: Record<string, unknown> = {};
    for (const [key, nested] of Object.entries(value)) {
      copy[key] = deepFreeze(nested);
    }
    return Object.freeze(copy) as T;
  }
  return value;
}

/**
 * Validates an already-parsed catalog document and returns a frozen copy.
 * Fails when the document is invalid or when its `catalog` field is not the
 * `name` the caller asked for, so a `brands` loader can never silently accept
 * a `shorteners` file.
 */
export function loadCatalog<N extends CatalogName>(name: N, json: unknown): LoadCatalogResult<N> {
  const validation = validateCatalog(json);
  if (!validation.ok) {
    return { success: false, errors: validation.errors };
  }

  const document = json as CatalogDocument<CatalogName>;
  if (document.catalog !== name) {
    return {
      success: false,
      errors: [`catalog name mismatch: expected "${name}", found "${document.catalog}"`],
    };
  }

  return { success: true, value: deepFreeze(document) as Readonly<CatalogDocument<N>> };
}
