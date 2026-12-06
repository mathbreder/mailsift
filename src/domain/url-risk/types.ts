/**
 * Public types for static URL risk analysis.
 *
 * Signals are observations about URL strings. They are not verdicts: a
 * signal never states that a redirect was followed or verified, and
 * `redirectResolution` is always `not_attempted`.
 */

export const URL_RISK_SIGNAL_CODES = [
  'VISIBLE_DESTINATION_MISMATCH',
  'LOOKALIKE_DESTINATION',
  'IP_LITERAL_HOST',
  'URL_SHORTENER',
  'EMBEDDED_REDIRECT_TARGET',
  'EMBEDDED_TARGET_DIFFERENT_DOMAIN',
  'KNOWN_REWRITE_WRAPPER',
  'REWRITE_TARGET_NOT_DECODED',
  'REWRITE_TARGET_MATCHES_VISIBLE',
  'TRACKING_HOST_EXPECTED',
  'MIXED_SCRIPT_HOST',
  'PUNYCODE_HOST',
  'USERINFO_IN_URL',
  'UNUSUAL_PORT',
  'DEEP_SUBDOMAIN_HOST',
] as const;

export type UrlRiskSignalCode = (typeof URL_RISK_SIGNAL_CODES)[number];

/** Same scale as the security signal detector, so the two can be compared when merged. */
export const URL_RISK_SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'] as const;

export type UrlRiskSeverity = (typeof URL_RISK_SEVERITIES)[number];

/**
 * `observed`: a static fact about the URL string.
 * `expected_pattern`: a known pattern with a common legitimate origin (tracking, rewriting). Not verified.
 * `not_verified`: the analysis could not decode the target. It is not a negative result.
 */
export const URL_RISK_CLAIMS = ['observed', 'expected_pattern', 'not_verified'] as const;

export type UrlRiskClaim = (typeof URL_RISK_CLAIMS)[number];

/** `destination`: the link's own href. `embedded`: a URL found inside the href. */
export const URL_RISK_SCOPES = ['destination', 'embedded'] as const;

export type UrlRiskScope = (typeof URL_RISK_SCOPES)[number];

export const MALFORMED_REASONS = [
  'invalid_href',
  'empty_href',
  'href_too_long',
  'invalid_url',
  'missing_scheme',
  'unsupported_scheme',
  'invalid_host',
] as const;

export type MalformedReason = (typeof MALFORMED_REASONS)[number];

export interface UrlRiskSignal {
  readonly code: UrlRiskSignalCode;
  readonly claim: UrlRiskClaim;
  readonly scope: UrlRiskScope;
  readonly severity: UrlRiskSeverity;
  /** Relative weight from `URL_RISK_SIGNAL_SPECS`, plus the sender-domain bonus when it applies. */
  readonly weight: number;
  /** ASCII hostname the signal refers to. Never includes path or query. */
  readonly host?: string;
  /** ASCII hostname of the visible text or the destination this signal is compared with. */
  readonly relatedHost?: string;
  /** Identifier of the known rewrite rule that produced the signal. */
  readonly rewriteRule?: string;
}

export interface LinkCandidate {
  readonly href: string;
  /** Text shown to the reader, when the link is HTML or has a visible label. */
  readonly visibleText?: string | null;
}

export interface LinkAssessment {
  readonly index: number;
  readonly status: 'analyzed' | 'malformed';
  readonly malformedReason: MalformedReason | null;
  readonly destinationHost: string | null;
  readonly visibleHost: string | null;
  readonly signals: readonly UrlRiskSignal[];
  readonly redirectResolution: 'not_attempted';
}

export interface UrlRiskBatch {
  readonly links: readonly LinkAssessment[];
  readonly truncated: boolean;
  readonly omitted: number;
}
