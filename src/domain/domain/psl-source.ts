import { parse } from 'tldts';

/**
 * Provenance of the Public Suffix List data behind `normalizeHostname`.
 *
 * The PSL is embedded in the compiled `tldts` bundle. Its package metadata
 * does not state which PSL revision was generated, so `pslVersion` and
 * `pslCommitDate` are recorded as "unknown" rather than guessed. Update
 * `packageVersion` together with the `tldts` entry in package.json.
 */
export const PSL_SOURCE = {
  package: 'tldts',
  packageVersion: '7.6.4',
  pslVersion: 'unknown',
  pslCommitDate: 'unknown',
  license: 'MIT',
} as const;

export interface PublicSuffixLookup {
  publicSuffix: string | null;
  registrableDomain: string | null;
  isPrivate: boolean;
}

/**
 * Finds the public suffix and registrable domain (eTLD+1) of an ASCII
 * hostname against the ICANN and private sections of the PSL. Used only to
 * locate the registrable-domain boundary; it has no relation to DMARC or
 * DNS-based policy discovery.
 */
export function lookupPublicSuffix(asciiHostname: string): PublicSuffixLookup {
  const result = parse(asciiHostname, { allowPrivateDomains: true });
  return {
    publicSuffix: result.publicSuffix,
    registrableDomain: result.domain,
    isPrivate: result.isPrivate === true,
  };
}
