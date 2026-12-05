/**
 * Strict http(s) URL parsing for URL risk analysis. Uses only the WHATWG URL
 * parser, which is string processing: nothing is resolved, fetched or opened.
 */

import { normalizeHostname, type NormalizedHostname } from '../domain/normalize-domain.js';
import type { PublicSuffixLookup } from '../domain/public-suffix.js';
import { MAX_HREF_LENGTH } from './limits.js';
import type { MalformedReason } from './types.js';

export interface ParsedWebUrl {
  readonly url: URL;
  readonly host: NormalizedHostname;
}

export type WebUrlParseResult =
  | { readonly ok: true; readonly value: ParsedWebUrl }
  | { readonly ok: false; readonly reason: MalformedReason };

const SCHEME_PREFIX = /^[a-z][a-z0-9+.-]*:\/\//i;

export function parseWebUrl(raw: unknown, lookup: PublicSuffixLookup): WebUrlParseResult {
  if (typeof raw !== 'string') {
    return { ok: false, reason: 'invalid_href' };
  }

  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: false, reason: 'empty_href' };
  }
  if (trimmed.length > MAX_HREF_LENGTH) {
    return { ok: false, reason: 'href_too_long' };
  }

  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return { ok: false, reason: SCHEME_PREFIX.test(trimmed) ? 'invalid_url' : 'missing_scheme' };
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'unsupported_scheme' };
  }

  const host = normalizeHostname(url.hostname, lookup);
  if (host.error !== undefined || host.ascii === '') {
    return { ok: false, reason: 'invalid_host' };
  }

  return { ok: true, value: { url, host } };
}
