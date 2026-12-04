/**
 * Pure hostname normalization: IDNA (via the WHATWG URL host parser, the same
 * algorithm as Node's `url.domainToASCII`), punycode decoding for display,
 * IP literal detection, and registrable-domain boundaries from the PSL.
 *
 * Node built-ins are deliberately not used: this module ships in the
 * Thunderbird background bundle, where `node:url` is unavailable.
 *
 * Never throws: malformed or empty input yields `error` with empty strings.
 */

import type { PublicSuffixLookup } from './public-suffix.js';

export type HostnameErrorCode = 'empty_input' | 'malformed_hostname';

export interface NormalizedHostname {
  /** Lowercase ASCII (punycode) form, without trailing dot. Empty on error. */
  ascii: string;
  /** Unicode form of `ascii`, with `xn--` labels decoded. Empty on error. */
  unicode: string;
  isIp: boolean;
  /** eTLD+1 in ASCII form. Null for IP literals, bare suffixes and single labels. */
  registrableDomain: string | null;
  /** Public suffix in ASCII form, from the ICANN or private PSL section. */
  publicSuffix: string | null;
  error?: HostnameErrorCode;
}

const IPV4_PATTERN = /^\d{1,3}(\.\d{1,3}){3}$/;
const IPV6_LITERAL_PATTERN = /^[0-9a-f:.]+$/i;
const FORBIDDEN_HOSTNAME_CHARS = /[\u0000- \u007f/\\?#@:%[\]<>^|"'`{}*]/;

const PUNYCODE_PREFIX = 'xn--';
const PUNYCODE_BASE = 36;
const PUNYCODE_TMIN = 1;
const PUNYCODE_TMAX = 26;
const PUNYCODE_SKEW = 38;
const PUNYCODE_DAMP = 700;
const PUNYCODE_INITIAL_BIAS = 72;
const PUNYCODE_INITIAL_N = 128;
const MAX_CODE_POINT = 0x10ffff;

function failure(error: HostnameErrorCode): NormalizedHostname {
  return { ascii: '', unicode: '', isIp: false, registrableDomain: null, publicSuffix: null, error };
}

function ipLiteral(ascii: string): NormalizedHostname {
  return { ascii, unicode: ascii, isIp: true, registrableDomain: null, publicSuffix: null };
}

function normalizeIpv6(literal: string): NormalizedHostname {
  if (!literal.includes(':') || !IPV6_LITERAL_PATTERN.test(literal)) {
    return failure('malformed_hostname');
  }
  const serialized = new URL(`http://[${literal}]/`).hostname;
  return ipLiteral(serialized.slice(1, -1));
}

function punycodeDigit(code: number): number {
  if (code >= 0x30 && code <= 0x39) return code - 0x30 + 26;
  if (code >= 0x41 && code <= 0x5a) return code - 0x41;
  if (code >= 0x61 && code <= 0x7a) return code - 0x61;
  return -1;
}

function adaptBias(delta: number, pointCount: number, firstTime: boolean): number {
  let d = firstTime ? Math.floor(delta / PUNYCODE_DAMP) : Math.floor(delta / 2);
  d += Math.floor(d / pointCount);
  let k = 0;
  while (d > Math.floor(((PUNYCODE_BASE - PUNYCODE_TMIN) * PUNYCODE_TMAX) / 2)) {
    d = Math.floor(d / (PUNYCODE_BASE - PUNYCODE_TMIN));
    k += PUNYCODE_BASE;
  }
  return k + Math.floor(((PUNYCODE_BASE - PUNYCODE_TMIN + 1) * d) / (d + PUNYCODE_SKEW));
}

/**
 * RFC 3492 punycode decoding of the part after `xn--`. Returns null when the
 * input is not valid punycode, so callers can keep the original label.
 */
function decodePunycode(encoded: string): string | null {
  const output: number[] = [];
  const basicEnd = encoded.lastIndexOf('-');
  if (basicEnd > 0) {
    for (let index = 0; index < basicEnd; index++) {
      const code = encoded.charCodeAt(index);
      if (code >= 0x80) return null;
      output.push(code);
    }
  }

  let n = PUNYCODE_INITIAL_N;
  let i = 0;
  let bias = PUNYCODE_INITIAL_BIAS;
  let pos = basicEnd > 0 ? basicEnd + 1 : 0;

  while (pos < encoded.length) {
    const previousI = i;
    let weight = 1;
    for (let k = PUNYCODE_BASE; ; k += PUNYCODE_BASE) {
      if (pos >= encoded.length) return null;
      const digit = punycodeDigit(encoded.charCodeAt(pos++));
      if (digit < 0) return null;
      i += digit * weight;
      const t =
        k <= bias ? PUNYCODE_TMIN : k >= bias + PUNYCODE_TMAX ? PUNYCODE_TMAX : k - bias;
      if (digit < t) break;
      weight *= PUNYCODE_BASE - t;
    }

    const pointCount = output.length + 1;
    bias = adaptBias(i - previousI, pointCount, previousI === 0);
    n += Math.floor(i / pointCount);
    i %= pointCount;
    if (n > MAX_CODE_POINT || (n >= 0xd800 && n <= 0xdfff)) return null;
    output.splice(i, 0, n);
    i++;
  }

  if (output.length === 0) return null;
  return String.fromCodePoint(...output);
}

function decodeLabel(label: string): string {
  if (!label.startsWith(PUNYCODE_PREFIX)) return label;
  return decodePunycode(label.slice(PUNYCODE_PREFIX.length)) ?? label;
}

function normalizeValue(input: string, lookup: PublicSuffixLookup): NormalizedHostname {
  if (typeof input !== 'string') return failure('malformed_hostname');

  const trimmed = input.trim();
  if (trimmed.length === 0) return failure('empty_input');

  const openBracket = trimmed.startsWith('[');
  const closeBracket = trimmed.endsWith(']');
  if (openBracket !== closeBracket) return failure('malformed_hostname');
  if (openBracket) return normalizeIpv6(trimmed.slice(1, -1));
  if (trimmed.includes(':')) return normalizeIpv6(trimmed);

  const name = trimmed.endsWith('.') ? trimmed.slice(0, -1) : trimmed;
  if (
    name.length === 0 ||
    name.startsWith('.') ||
    name.endsWith('.') ||
    name.includes('..') ||
    FORBIDDEN_HOSTNAME_CHARS.test(name)
  ) {
    return failure('malformed_hostname');
  }

  const ascii = new URL(`http://${name}`).hostname;
  if (IPV4_PATTERN.test(ascii)) return ipLiteral(ascii);

  const { publicSuffix, registrableDomain } = lookup(ascii);
  return {
    ascii,
    unicode: ascii.split('.').map(decodeLabel).join('.'),
    isIp: false,
    registrableDomain,
    publicSuffix,
  };
}

/**
 * Normalizes a hostname for comparison and display. Accepts uppercase,
 * an optional single trailing dot, Unicode or punycode labels, IPv4 and
 * bracketed or bare IPv6 literals. Registrable-domain boundaries come from
 * `lookup`, a Public Suffix List port (e.g. `lookupPublicSuffix` from
 * `src/infrastructure/domain/psl-source.ts`), including its private section
 * (e.g. `github.io`).
 */
export function normalizeHostname(input: string, lookup: PublicSuffixLookup): NormalizedHostname {
  try {
    return normalizeValue(input, lookup);
  } catch {
    return failure('malformed_hostname');
  }
}
