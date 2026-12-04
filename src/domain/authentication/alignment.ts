/**
 * Relaxed identifier alignment (RFC 7489 section 3.1.2) between an
 * authenticated identity (`smtp.mailfrom`, `header.d`) and the visible From
 * domain. Strict mode is not modelled: the DMARC record's `adkim`/`aspf` tags
 * are not visible to this module, so relaxed alignment (the DMARC default)
 * is always used.
 *
 * Pure logic. The registrable domain comes from the caller's
 * `PublicSuffixLookup`, so no bundled suffix list is needed here.
 */

import { normalizeHostname } from '../domain/normalize-domain.js';
import type { PublicSuffixLookup } from '../domain/public-suffix.js';

export type AlignmentResult = 'aligned' | 'misaligned' | 'unknown';

export interface AlignmentDomain {
  readonly ascii: string;
  readonly registrableDomain: string | null;
}

const MAX_DOMAIN_INPUT_LENGTH = 320;

/**
 * Normalizes a domain-valued header property. Returns undefined for missing,
 * oversized, malformed or IP-literal input, which callers report as unknown
 * alignment rather than misalignment.
 */
export function resolveAlignmentDomain(
  value: unknown,
  lookup: PublicSuffixLookup
): AlignmentDomain | undefined {
  if (typeof value !== 'string' || value.length === 0 || value.length > MAX_DOMAIN_INPUT_LENGTH) {
    return undefined;
  }
  const host = normalizeHostname(value, lookup);
  if (host.error !== undefined || host.isIp || host.ascii.length === 0) return undefined;
  return { ascii: host.ascii, registrableDomain: host.registrableDomain };
}

/**
 * Extracts the domain of a mailbox-valued property such as `smtp.mailfrom`.
 * Returns undefined for the null sender (`<>`) or any value without a domain.
 * Only the domain is ever returned, never the local part.
 */
export function domainOfMailbox(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const mailbox = value.trim().replace(/^<|>$/g, '');
  const at = mailbox.lastIndexOf('@');
  return at >= 0 && at < mailbox.length - 1 ? mailbox.slice(at + 1) : undefined;
}

/**
 * Relaxed alignment: identical ASCII domains align, otherwise both must share
 * a registrable domain. A missing side yields `unknown`, not `misaligned`.
 */
export function checkAlignment(
  identity: AlignmentDomain | undefined,
  fromDomain: AlignmentDomain | undefined
): AlignmentResult {
  if (identity === undefined || fromDomain === undefined) return 'unknown';
  if (identity.ascii === fromDomain.ascii) return 'aligned';
  if (identity.registrableDomain === null || fromDomain.registrableDomain === null) {
    return 'misaligned';
  }
  return identity.registrableDomain === fromDomain.registrableDomain ? 'aligned' : 'misaligned';
}
