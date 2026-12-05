/**
 * Helpers for comparing destination and visible domains: lookalike detection
 * (edit distance plus common digit and letter substitutions), mixed-script
 * labels, and the Unicode form of a registrable domain.
 */

import type { NormalizedHostname } from '../domain/normalize-domain.js';
import { LOOKALIKE_MAX_DISTANCE, LOOKALIKE_MIN_LABEL_LENGTH, MAX_HOSTNAME_LENGTH } from './limits.js';

/**
 * Registrable domain in Unicode form, taken from the Unicode host. Returns null
 * when the host has no registrable domain (IP literals, bare suffixes).
 */
export function unicodeRegistrableDomain(host: NormalizedHostname): string | null {
  if (host.registrableDomain === null) {
    return null;
  }
  const count = host.registrableDomain.split('.').length;
  return host.unicode.split('.').slice(-count).join('.');
}

const CONFUSABLE_REPLACEMENTS: ReadonlyArray<readonly [string, string]> = [
  ['rn', 'm'],
  ['vv', 'w'],
  ['0', 'o'],
  ['1', 'l'],
  ['3', 'e'],
  ['5', 's'],
];

function confusableKey(value: string): string {
  let key = value.toLowerCase();
  for (const [from, to] of CONFUSABLE_REPLACEMENTS) {
    key = key.split(from).join(to);
  }
  return key;
}

function levenshtein(a: readonly string[], b: readonly string[]): number {
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);

  for (let i = 1; i <= a.length; i++) {
    const current: number[] = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(
        (current[j - 1] as number) + 1,
        (previous[j] as number) + 1,
        (previous[j - 1] as number) + cost,
      );
    }
    previous = current;
  }

  return previous[b.length] as number;
}

function hasMinimumFirstLabel(domain: string): boolean {
  const firstLabel = domain.split('.')[0] ?? '';
  return Array.from(firstLabel).length >= LOOKALIKE_MIN_LABEL_LENGTH;
}

/**
 * True when two distinct registrable domains look alike: a confusable-key match
 * (for example a digit standing in for a letter) or an edit distance within
 * LOOKALIKE_MAX_DISTANCE. Both first labels must be long enough to avoid
 * flagging short names.
 */
export function isLookalike(candidate: string, reference: string): boolean {
  const a = candidate.toLowerCase();
  const b = reference.toLowerCase();

  if (a === b || a.length > MAX_HOSTNAME_LENGTH || b.length > MAX_HOSTNAME_LENGTH) {
    return false;
  }
  if (!hasMinimumFirstLabel(a) || !hasMinimumFirstLabel(b)) {
    return false;
  }
  if (confusableKey(a) === confusableKey(b)) {
    return true;
  }

  return levenshtein(Array.from(a), Array.from(b)) <= LOOKALIKE_MAX_DISTANCE;
}

/** True when a single Unicode label mixes Latin letters with Cyrillic or Greek letters. */
export function hasMixedScriptLabel(unicodeHost: string): boolean {
  return unicodeHost
    .split('.')
    .some((label) => /\p{Script=Latin}/u.test(label) && /[\p{Script=Cyrillic}\p{Script=Greek}]/u.test(label));
}
