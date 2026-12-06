/**
 * Severity and relative weight of each URL risk signal. Weights are product
 * decisions for ranking signals inside this module; they are not probabilities
 * and do not combine into a verdict. The composition happens in
 * `src/domain/security-evidence/`.
 *
 * Form-only observations (the URL's shape, with no comparison) weigh at most
 * `MAX_FORM_ONLY_WEIGHT`. An observed signal about a host outside the sender's
 * registrable domain adds `FOREIGN_SENDER_DOMAIN_WEIGHT_BONUS`, so its weight is
 * always above any form-only weight.
 */

import type { UrlRiskSeverity, UrlRiskSignalCode } from './types.js';

export interface UrlRiskSignalSpec {
  readonly severity: UrlRiskSeverity;
  readonly weight: number;
}

/** Bonus for an observed signal whose host differs from the sender's registrable domain. */
export const FOREIGN_SENDER_DOMAIN_WEIGHT_BONUS = 20;

export const URL_RISK_SIGNAL_SPECS: Readonly<Record<UrlRiskSignalCode, UrlRiskSignalSpec>> = {
  VISIBLE_DESTINATION_MISMATCH: { severity: 'high', weight: 25 },
  LOOKALIKE_DESTINATION: { severity: 'high', weight: 35 },
  EMBEDDED_TARGET_DIFFERENT_DOMAIN: { severity: 'high', weight: 20 },
  IP_LITERAL_HOST: { severity: 'high', weight: 15 },
  MIXED_SCRIPT_HOST: { severity: 'high', weight: 15 },
  USERINFO_IN_URL: { severity: 'high', weight: 15 },
  PUNYCODE_HOST: { severity: 'medium', weight: 10 },
  URL_SHORTENER: { severity: 'medium', weight: 10 },
  EMBEDDED_REDIRECT_TARGET: { severity: 'low', weight: 5 },
  UNUSUAL_PORT: { severity: 'low', weight: 5 },
  DEEP_SUBDOMAIN_HOST: { severity: 'low', weight: 5 },
  REWRITE_TARGET_NOT_DECODED: { severity: 'low', weight: 3 },
  KNOWN_REWRITE_WRAPPER: { severity: 'info', weight: 0 },
  REWRITE_TARGET_MATCHES_VISIBLE: { severity: 'info', weight: 0 },
  TRACKING_HOST_EXPECTED: { severity: 'info', weight: 0 },
};

/** Largest base weight among signals that describe only the URL's form. */
export const MAX_FORM_ONLY_WEIGHT = 15;
