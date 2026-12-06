/**
 * Brand impersonation assessment for one hostname against a compiled
 * protected-brand reference. Pure and offline.
 *
 * Similarity is a signal, not a proof. The statuses are:
 * - `suspicious`: at least one medium or high confidence signal. Review
 *   recommended; this is the only status that may be shown as an alert.
 * - `weak_signal`: only low confidence signals (for example an isolated
 *   Punycode label). Never an alert on its own.
 * - `unrelated`: evaluated, no similarity found. Negative, not unknown.
 * - `authorized`: the host is an authorized domain (or a subdomain of one).
 *   No signal is produced, even if the name looks like a brand.
 * - `not_evaluated`: the input could not be assessed. This is not a negative.
 *
 * Results never contain the hostname or any part of it, only brand ids,
 * signal codes, and positions.
 */

import { normalizeHostname } from '../domain/normalize-domain.js';
import type { PublicSuffixLookup } from '../domain/public-suffix.js';
import { BRAND_REFERENCE_LIMITS, type BrandReference } from './brand-reference.js';
import { boundedEditDistance } from './edit-distance.js';
import {
  foldAccents,
  foldConfusables,
  foldDigitLookalikes,
  foldRnToM,
  hasConfusableCharacter,
  isMixedLatinAndCyrillicOrGreek,
} from './skeleton.js';

export type BrandImpersonationStatus = 'suspicious' | 'weak_signal' | 'unrelated' | 'authorized' | 'not_evaluated';

export type BrandSignalConfidence = 'high' | 'medium' | 'low';

export type BrandSignalCode =
  | 'homoglyph'
  | 'mixed_script'
  | 'accent_variant'
  | 'digit_substitution'
  | 'multichar_substitution'
  | 'typosquat'
  | 'brand_token'
  | 'brand_compound'
  | 'tld_swap'
  | 'punycode_label';

export type BrandSignalPosition = 'registrable' | 'subdomain';

export type BrandNotEvaluatedReason =
  | 'empty_input'
  | 'malformed_hostname'
  | 'too_long'
  | 'malformed_label'
  | 'ip_literal'
  | 'no_registrable_domain';

export interface BrandSignal {
  readonly code: BrandSignalCode;
  readonly confidence: BrandSignalConfidence;
  readonly brandId: string | null;
  readonly position: BrandSignalPosition;
}

export interface BrandImpersonationAssessment {
  readonly status: BrandImpersonationStatus;
  readonly reason: BrandNotEvaluatedReason | null;
  readonly authorizedBy: string | null;
  readonly confidence: BrandSignalConfidence | null;
  readonly signals: readonly BrandSignal[];
}

const CONFIDENCE_RANK: Readonly<Record<BrandSignalConfidence, number>> = {
  low: 1,
  medium: 2,
  high: 3,
};

const PUNYCODE_PREFIX = 'xn--';
const MAX_LABEL_LENGTH = 63;
const ASCII_LABEL_PATTERN = /^[a-z0-9-]+$/;

interface TokenMatch {
  readonly code: BrandSignalCode;
  readonly confidence: BrandSignalConfidence;
}

function notEvaluated(reason: BrandNotEvaluatedReason): BrandImpersonationAssessment {
  return { status: 'not_evaluated', reason, authorizedBy: null, confidence: null, signals: [] };
}

function isValidAsciiLabel(label: string): boolean {
  return (
    label.length > 0 &&
    label.length <= MAX_LABEL_LENGTH &&
    ASCII_LABEL_PATTERN.test(label) &&
    !label.startsWith('-') &&
    !label.endsWith('-')
  );
}

/**
 * Keywords shorter than this never use edit distance. On a 3-character brand
 * a single edit already reaches many unrelated short words, so those brands
 * are matched only by exact, accent, digit, homoglyph and "rn"/"m" rules.
 */
export const MIN_FUZZY_KEYWORD_LENGTH = 4;

/**
 * Longest keyword that tolerates one edit. Up to this length one edit is a
 * large share of the name, so a single typo is allowed but two edits are not,
 * which keeps short common words from matching a brand.
 */
export const SHORT_KEYWORD_MAX_LENGTH = 7;

/** Maximum optimal-string-alignment distance for keywords of 4 to 7 characters. */
export const MAX_EDIT_DISTANCE_SHORT_KEYWORD = 1;

/**
 * Maximum distance for keywords of 8 characters or more. A longer name keeps
 * most of its letters after two typos, so two edits are still recognizable as
 * the same brand without matching unrelated names of similar length.
 */
export const MAX_EDIT_DISTANCE_LONG_KEYWORD = 2;

function allowedEditDistance(keyword: string): number {
  if (keyword.length < MIN_FUZZY_KEYWORD_LENGTH) return 0;
  return keyword.length <= SHORT_KEYWORD_MAX_LENGTH
    ? MAX_EDIT_DISTANCE_SHORT_KEYWORD
    : MAX_EDIT_DISTANCE_LONG_KEYWORD;
}

interface LabelCandidate {
  readonly value: string;
  readonly fromHyphenPart: boolean;
}

/**
 * The whole label, plus each hyphen-separated part when the label contains a
 * hyphen. A brand inside a compound label ("brand-secure") is then matched on
 * its part, and "brand" equal to one part is reported as `brand_compound`.
 */
function labelCandidates(label: string): readonly LabelCandidate[] {
  const candidates: LabelCandidate[] = [{ value: label, fromHyphenPart: false }];
  if (label.includes('-')) {
    for (const part of label.split('-')) {
      if (part.length > 0) candidates.push({ value: part, fromHyphenPart: true });
    }
  }
  return candidates;
}

function matchToken(token: string, keyword: string): TokenMatch | null {
  if (token === keyword) {
    return { code: 'brand_token', confidence: 'medium' };
  }
  if (hasConfusableCharacter(token) && foldDigitLookalikes(foldConfusables(token)) === keyword) {
    return { code: 'homoglyph', confidence: 'high' };
  }
  if (foldAccents(token) === keyword) {
    return { code: 'accent_variant', confidence: 'medium' };
  }
  if (foldDigitLookalikes(token) === keyword) {
    return { code: 'digit_substitution', confidence: 'medium' };
  }
  if (foldRnToM(token) === keyword) {
    return { code: 'multichar_substitution', confidence: 'medium' };
  }
  const maxDistance = allowedEditDistance(keyword);
  if (maxDistance > 0 && boundedEditDistance(token, keyword, maxDistance) <= maxDistance) {
    return { code: 'typosquat', confidence: 'medium' };
  }
  return null;
}

function findAuthorizedOwner(
  labels: readonly string[],
  authorizedHosts: BrandReference['authorizedHosts']
): string | null | undefined {
  for (let start = 0; start < labels.length; start++) {
    const candidate = labels.slice(start).join('.');
    const owner = authorizedHosts.get(candidate);
    if (owner !== undefined) return owner;
  }
  return undefined;
}

/**
 * Assesses one hostname against the protected-brand reference. The lookup is
 * the Public Suffix List port used by `normalizeHostname`. Accepts any value
 * so that missing or malformed input yields `not_evaluated` instead of throwing.
 */
export function assessBrandImpersonation(
  hostname: unknown,
  reference: BrandReference,
  lookup: PublicSuffixLookup
): BrandImpersonationAssessment {
  if (hostname === undefined || hostname === null) return notEvaluated('empty_input');
  if (typeof hostname !== 'string') return notEvaluated('malformed_hostname');

  const trimmed = hostname.trim();
  if (trimmed.length === 0) return notEvaluated('empty_input');
  if (trimmed.length > BRAND_REFERENCE_LIMITS.maxHostnameLength) return notEvaluated('too_long');

  const host = normalizeHostname(trimmed, lookup);
  if (host.error !== undefined) {
    return notEvaluated(host.error === 'empty_input' ? 'empty_input' : 'malformed_hostname');
  }
  if (host.isIp) return notEvaluated('ip_literal');

  const labels = host.ascii.split('.');
  if (!labels.every(isValidAsciiLabel)) return notEvaluated('malformed_label');
  if (host.registrableDomain === null || host.publicSuffix === null) {
    return notEvaluated('no_registrable_domain');
  }

  const authorizedBy = findAuthorizedOwner(labels, reference.authorizedHosts);
  if (authorizedBy !== undefined) {
    return { status: 'authorized', reason: null, authorizedBy, confidence: null, signals: [] };
  }

  const suffixLabelCount = host.publicSuffix.split('.').length;
  const unicodeLabels = host.unicode.split('.');
  const registrableIndex = labels.length - suffixLabelCount - 1;
  const signals = new Map<string, BrandSignal>();

  const addSignal = (signal: BrandSignal): void => {
    const key = `${signal.code}|${signal.brandId ?? ''}|${signal.position}`;
    if (!signals.has(key)) signals.set(key, signal);
  };

  const registrableLabel = labels[registrableIndex];
  for (const rule of reference.registrableRules) {
    if (rule.label === registrableLabel && rule.registrable !== host.registrableDomain) {
      addSignal({ code: 'tld_swap', confidence: 'medium', brandId: rule.brandId, position: 'registrable' });
    }
  }

  for (let index = 0; index < labels.length - suffixLabelCount; index++) {
    const position: BrandSignalPosition = index === registrableIndex ? 'registrable' : 'subdomain';
    const asciiLabel = labels[index];
    const token = unicodeLabels[index];

    if (asciiLabel.startsWith(PUNYCODE_PREFIX)) {
      addSignal({ code: 'punycode_label', confidence: 'low', brandId: null, position });
    }
    if (isMixedLatinAndCyrillicOrGreek(token)) {
      addSignal({ code: 'mixed_script', confidence: 'medium', brandId: null, position });
    }
    for (const candidate of labelCandidates(token)) {
      for (const brand of reference.brands) {
        const match = matchToken(candidate.value, brand.keyword);
        if (match === null) continue;
        const code = candidate.fromHyphenPart && match.code === 'brand_token' ? 'brand_compound' : match.code;
        addSignal({ code, confidence: match.confidence, brandId: brand.id, position });
      }
    }
  }

  const list = [...signals.values()];
  if (list.length === 0) {
    return { status: 'unrelated', reason: null, authorizedBy: null, confidence: null, signals: [] };
  }

  const confidence = list.reduce<BrandSignalConfidence>(
    (strongest, signal) =>
      CONFIDENCE_RANK[signal.confidence] > CONFIDENCE_RANK[strongest] ? signal.confidence : strongest,
    'low'
  );
  const status: BrandImpersonationStatus = CONFIDENCE_RANK[confidence] >= CONFIDENCE_RANK.medium
    ? 'suspicious'
    : 'weak_signal';

  return { status, reason: null, authorizedBy: null, confidence, signals: list };
}
