/**
 * Extracts the destination a visible link text claims to point to. Only two
 * shapes count: a full http(s) URL, or a bare domain with an optional path.
 * Any other text (prose, labels such as "click here") yields no destination.
 */

import { normalizeHostname, type NormalizedHostname } from '../domain/normalize-domain.js';
import type { PublicSuffixLookup } from '../domain/public-suffix.js';
import { MAX_VISIBLE_TEXT_LENGTH } from './limits.js';
import { parseWebUrl } from './web-url.js';

const HTTP_PREFIX = /^https?:\/\//i;
const DOMAIN_LIKE = /^(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?:\/\S*)?$/u;

export function visibleHostFromText(text: unknown, lookup: PublicSuffixLookup): NormalizedHostname | null {
  if (typeof text !== 'string') {
    return null;
  }

  const trimmed = text.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_VISIBLE_TEXT_LENGTH) {
    return null;
  }

  if (HTTP_PREFIX.test(trimmed)) {
    const parsed = parseWebUrl(trimmed, lookup);
    return parsed.ok ? parsed.value.host : null;
  }

  if (!DOMAIN_LIKE.test(trimmed)) {
    return null;
  }

  const host = normalizeHostname(trimmed.split('/')[0] ?? '', lookup);
  return host.error === undefined && host.ascii !== '' ? host : null;
}
