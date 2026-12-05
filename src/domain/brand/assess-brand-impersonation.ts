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
  | 'typosquat'
  | 'brand_token'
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

function allowedEditDistance(keyword: string): number {
  if (keyword.length < 4) return 0;
  return keyword.length <= 7 ? 1 : 2;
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
    for (const brand of reference.brands) {
      const match = matchToken(token, brand.keyword);
      if (match !== null) {
        addSignal({ code: match.code, confidence: match.confidence, brandId: brand.id, position });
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
