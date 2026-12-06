/**
 * Static characteristics of remote image references (MV-07).
 *
 * The references come from the inert HTML extractor (MV-05), passed in as
 * plain structural data: the domain never imports infrastructure. This module
 * only reads strings. It does not fetch, HEAD, resolve redirects, do DNS, or
 * decide that a message is tracking. Each characteristic is a contextual
 * indicator with a small score contribution. Indicators are never a proof of
 * tracking or of phishing, and they cannot escalate a verdict alone.
 *
 * SECURITY: signals keep only an id, a severity, a score impact and a count.
 * No URL, host or name from the message appears in the result.
 */

import { normalizeHostname } from '../domain/normalize-domain.js';
import type { PublicSuffixLookup } from '../domain/public-suffix.js';

export type StaticImageReferenceKind = 'img' | 'srcset' | 'background' | 'css-url';

export type StaticImageReferenceScheme = 'cid' | 'data' | 'http' | 'other' | 'relative';

/**
 * The part of an image reference this module reads. `url` is the stored text
 * (not resolved). `declaredWidth` and `declaredHeight` are the raw `width` and
 * `height` attributes of an `img`, when present.
 */
export interface StaticImageReference {
  readonly kind: StaticImageReferenceKind;
  readonly scheme: StaticImageReferenceScheme;
  readonly url: string;
  readonly declaredWidth?: string;
  readonly declaredHeight?: string;
}

export const REMOTE_IMAGE_SIGNAL_IDS = [
  'remote_image.third_party_domain',
  'remote_image.tracking_indicator',
  'remote_image.declared_1x1',
  'remote_image.many_remote_images',
] as const;

export type RemoteImageSignalId = (typeof REMOTE_IMAGE_SIGNAL_IDS)[number];

export type RemoteImageSignalSeverity = 'low' | 'medium';

/**
 * One characteristic found in the message. `count` is the number of distinct
 * remote URLs that show it (repeated URLs count once).
 */
export interface RemoteImageSignal {
  readonly id: RemoteImageSignalId;
  readonly severity: RemoteImageSignalSeverity;
  readonly scoreImpact: number;
  readonly count: number;
}

export interface RemoteImageAssessment {
  readonly signals: readonly RemoteImageSignal[];
  /** Distinct remote (http/https) URLs found, before any indicator is applied. */
  readonly remoteCount: number;
  /** Sum of the signals' score impacts. */
  readonly scoreImpact: number;
}

/** Remote image whose registrable domain differs from the sender's. */
export const THIRD_PARTY_IMAGE_SCORE = 3;

/** Remote image whose file name or query parameter names look like tracking. */
export const TRACKING_INDICATOR_SCORE = 6;

/** Remote `img` that declares both width and height as 1. */
export const DECLARED_1X1_SCORE = 6;

/** Message with more distinct remote images than `MANY_REMOTE_IMAGES_THRESHOLD`. */
export const MANY_REMOTE_IMAGES_SCORE = 4;

/**
 * Distinct remote images above which the signal fires. Legitimate newsletters
 * can carry dozens of images, so this is set high and the signal stays low.
 */
export const MANY_REMOTE_IMAGES_THRESHOLD = 30;

/** Largest total score the four characteristics can add together. */
export const REMOTE_IMAGE_SIGNAL_MAX_SCORE =
  THIRD_PARTY_IMAGE_SCORE + TRACKING_INDICATOR_SCORE + DECLARED_1X1_SCORE + MANY_REMOTE_IMAGES_SCORE;

/** Largest total score of the tracking-only signals (tracking indicator and declared 1x1). */
export const TRACKING_ONLY_MAX_SCORE = TRACKING_INDICATOR_SCORE + DECLARED_1X1_SCORE;

/**
 * File-name and parameter-name tokens that suggest tracking. Tokens are the
 * lowercase alphanumeric runs of the name. `open.gif` is matched separately
 * because it spans a dot.
 */
const TRACKING_NAME_TOKENS: ReadonlySet<string> = new Set([
  'pixel',
  'beacon',
  'track',
  'tracking',
  'tracker',
  '1x1',
]);

const OPEN_GIF_FILE_NAME = /(?:^|[^a-z0-9])open\.gif$/;

const DIMENSION_PATTERN = /^(\d+)(?:\.\d*)?(?:px)?$/i;

/**
 * Derives the characteristics of the remote image references in a message.
 * Only `http` and `https` references are considered; `cid:`, `data:` and other
 * schemes are ignored. Relative references are ignored too.
 *
 * `senderDomain` is the From domain. When it cannot be normalized, the
 * third-party check is skipped rather than guessed. A reference whose URL
 * cannot be parsed contributes to no characteristic.
 */
export function detectRemoteImageSignals(
  references: readonly StaticImageReference[],
  senderDomain: string,
  lookup: PublicSuffixLookup
): RemoteImageAssessment {
  const remote = distinctRemoteReferences(references);
  const senderRegistrable = registrableOf(senderDomain, lookup);

  const thirdParty = new Set<string>();
  const tracking = new Set<string>();
  const declared1x1 = new Set<string>();

  for (const reference of remote) {
    const parsed = parseRemoteUrl(reference.url);
    if (parsed === undefined) {
      continue;
    }

    if (senderRegistrable !== undefined) {
      const host = registrableOf(parsed.hostname, lookup);
      if (host !== undefined && host !== senderRegistrable) {
        thirdParty.add(reference.url);
      }
    }

    const width = parseDimension(reference.declaredWidth);
    const height = parseDimension(reference.declaredHeight);
    if (width === 1 && height === 1) {
      declared1x1.add(reference.url);
    }
    if (width === 1 || height === 1 || hasTrackingName(parsed)) {
      tracking.add(reference.url);
    }
  }

  const signals: RemoteImageSignal[] = [];
  pushSignal(signals, 'remote_image.third_party_domain', 'low', THIRD_PARTY_IMAGE_SCORE, thirdParty.size);
  pushSignal(signals, 'remote_image.tracking_indicator', 'medium', TRACKING_INDICATOR_SCORE, tracking.size);
  pushSignal(signals, 'remote_image.declared_1x1', 'medium', DECLARED_1X1_SCORE, declared1x1.size);
  if (remote.length > MANY_REMOTE_IMAGES_THRESHOLD) {
    pushSignal(signals, 'remote_image.many_remote_images', 'low', MANY_REMOTE_IMAGES_SCORE, remote.length);
  }

  return {
    signals,
    remoteCount: remote.length,
    scoreImpact: signals.reduce((sum, signal) => sum + signal.scoreImpact, 0),
  };
}

function pushSignal(
  signals: RemoteImageSignal[],
  id: RemoteImageSignalId,
  severity: RemoteImageSignalSeverity,
  scoreImpact: number,
  count: number
): void {
  if (count > 0) {
    signals.push({ id, severity, scoreImpact, count });
  }
}

function distinctRemoteReferences(
  references: readonly StaticImageReference[]
): StaticImageReference[] {
  const seen = new Map<string, StaticImageReference>();
  for (const reference of references) {
    if (reference.scheme !== 'http' || seen.has(reference.url)) {
      continue;
    }
    seen.set(reference.url, reference);
  }
  return [...seen.values()];
}

function parseRemoteUrl(raw: string): URL | undefined {
  try {
    return new URL(raw);
  } catch {
    return undefined;
  }
}

/**
 * Registrable domain (eTLD+1) through the PSL port, in the same form the
 * detector uses. Returns undefined for malformed input, so no comparison is made.
 */
function registrableOf(hostname: string, lookup: PublicSuffixLookup): string | undefined {
  const normalized = normalizeHostname(hostname, lookup);
  if (normalized.error !== undefined || normalized.ascii === '') {
    return undefined;
  }
  return normalized.registrableDomain ?? normalized.ascii;
}

/** Dimension as an integer, or undefined when the value is absent, empty or not numeric. */
function parseDimension(value: string | undefined): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const match = DIMENSION_PATTERN.exec(value.trim());
  return match ? Number.parseInt(match[1], 10) : undefined;
}

function hasTrackingName(url: URL): boolean {
  const segments = url.pathname.split('/');
  const fileName = (segments[segments.length - 1] ?? '').toLowerCase();
  if (OPEN_GIF_FILE_NAME.test(fileName)) {
    return true;
  }
  if (fileName.split(/[^a-z0-9]+/).some((token) => TRACKING_NAME_TOKENS.has(token))) {
    return true;
  }
  for (const name of url.searchParams.keys()) {
    if (name.toLowerCase().split(/[^a-z0-9]+/).some((token) => TRACKING_NAME_TOKENS.has(token))) {
      return true;
    }
  }
  return false;
}
