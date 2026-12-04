/**
 * Parser for `Authentication-Results` header values (RFC 8601), reduced to the
 * SPF, DKIM and DMARC results. Pure domain logic with no external dependencies.
 *
 * The parsed output is informational. Trust decisions (which `authserv-id` is
 * allowed to speak for the message) stay with the caller; the trust-aware
 * evaluation lives in `src/domain/authentication/`.
 */

import { splitUnquoted, stripComments, tokenize, unquote } from './header-syntax.js';

/** Maximum number of header values parsed from one message. */
export const MAX_AUTHENTICATION_RESULTS_HEADERS = 20;

/** Characters kept from each header value before parsing. */
export const MAX_AUTHENTICATION_RESULTS_LENGTH = 4_096;

const AUTHSERV_ID = /^[a-z0-9](?:[a-z0-9._+-]{0,252})$/i;
const METHOD_NAME = /^[a-z0-9-]{1,32}$/i;
const METHOD_RESULT = /^[a-z0-9-]{1,32}$/i;
const PROPERTY_KEY = /^[a-z0-9][a-z0-9.-]{0,127}$/i;

export interface AuthMethodResult {
  /** Lowercase result keyword, for example `pass`, `fail`, `none`. */
  readonly result: string;
  /** `ptype.property` values such as `header.d` or `smtp.mailfrom`, keys lowercased. */
  readonly properties: Readonly<Record<string, string>>;
}

export interface AuthenticationResultsEntry {
  /** Lowercase `authserv-id` of the server that wrote the header. */
  readonly authServId: string;
  /** Position of the header among the input values, starting at 0. */
  readonly headerIndex: number;
  /** First `spf` method result in the header, if present. */
  readonly spf?: AuthMethodResult;
  /** Every `dkim` method result in the header, in order (one per signature). */
  readonly dkim: readonly AuthMethodResult[];
  /** First `dmarc` method result in the header, if present. */
  readonly dmarc?: AuthMethodResult;
}

/**
 * Parses every `Authentication-Results` value into one entry per header with a
 * valid `authserv-id`. Entries keep header order (the topmost, most recent
 * header comes first).
 *
 * Non-string values are ignored. Malformed methods are skipped, and a header
 * without a valid `authserv-id` is dropped. Nothing throws.
 */
export function parseAuthenticationResults(
  headerValues: readonly unknown[] | null | undefined
): AuthenticationResultsEntry[] {
  if (!Array.isArray(headerValues)) return [];

  const entries: AuthenticationResultsEntry[] = [];
  const limit = Math.min(headerValues.length, MAX_AUTHENTICATION_RESULTS_HEADERS);

  for (let index = 0; index < limit; index++) {
    const value = headerValues[index];
    if (typeof value !== 'string') continue;

    const entry = parseOneHeader(value.slice(0, MAX_AUTHENTICATION_RESULTS_LENGTH), index);
    if (entry) entries.push(entry);
  }

  return entries;
}

function parseOneHeader(
  raw: string,
  headerIndex: number
): AuthenticationResultsEntry | undefined {
  const body = stripComments(raw).replace(/^\s*authentication-results\s*:/i, '');
  const [authSegment = '', ...methodSegments] = splitUnquoted(body, ';');

  const authServId = tokenize(authSegment)[0];
  if (authServId === undefined || !AUTHSERV_ID.test(authServId)) return undefined;

  let spf: AuthMethodResult | undefined;
  let dmarc: AuthMethodResult | undefined;
  const dkim: AuthMethodResult[] = [];

  for (const segment of methodSegments) {
    const parsed = parseMethod(segment);
    if (!parsed) continue;

    if (parsed.method === 'spf') {
      spf ??= parsed.result;
    } else if (parsed.method === 'dmarc') {
      dmarc ??= parsed.result;
    } else if (parsed.method === 'dkim') {
      dkim.push(parsed.result);
    }
  }

  return {
    authServId: authServId.toLowerCase(),
    headerIndex,
    spf,
    dkim,
    dmarc,
  };
}

function parseMethod(
  segment: string
): { method: string; result: AuthMethodResult } | undefined {
  const tokens = tokenize(segment);
  const first = tokens[0];
  if (first === undefined) return undefined;

  const eq = first.indexOf('=');
  if (eq <= 0) return undefined;

  const method = first.slice(0, eq).trim().toLowerCase();
  const result = unquote(first.slice(eq + 1)).trim().toLowerCase();
  if (!METHOD_NAME.test(method) || !METHOD_RESULT.test(result)) return undefined;

  const properties: Record<string, string> = {};
  for (const token of tokens.slice(1)) {
    const tokenEq = token.indexOf('=');
    if (tokenEq <= 0) continue;

    const key = token.slice(0, tokenEq).toLowerCase();
    if (!PROPERTY_KEY.test(key) || Object.prototype.hasOwnProperty.call(properties, key)) continue;

    properties[key] = unquote(token.slice(tokenEq + 1));
  }

  return { method, result: { result, properties } };
}
