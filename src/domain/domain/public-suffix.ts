/**
 * Port for Public Suffix List lookups. The domain depends only on this type;
 * the concrete PSL implementation lives in
 * `src/infrastructure/domain/psl-source.ts` and is passed in by the caller
 * (application layer or a test).
 *
 * The lookup receives an ASCII hostname and returns the public suffix and the
 * registrable domain (eTLD+1), or null for each when none exists.
 */
export type PublicSuffixLookup = (hostname: string) => {
  publicSuffix: string | null;
  registrableDomain: string | null;
};
