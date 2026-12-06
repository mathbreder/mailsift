export { assessUrlRisk, type UrlRiskOptions } from './assess-links.js';
export {
  LOOKALIKE_MAX_DISTANCE,
  LOOKALIKE_MIN_LABEL_LENGTH,
  MAX_EMBEDDED_DEPTH,
  MAX_EMBEDDED_TARGETS,
  MAX_HOST_LABELS,
  MAX_HREF_LENGTH,
  MAX_LINKS,
  MAX_QUERY_PARAMETERS,
  MAX_SUBDOMAIN_LABELS,
  MAX_VISIBLE_TEXT_LENGTH,
} from './limits.js';
export {
  FOREIGN_SENDER_DOMAIN_WEIGHT_BONUS,
  MAX_FORM_ONLY_WEIGHT,
  URL_RISK_SIGNAL_SPECS,
  type UrlRiskSignalSpec,
} from './signal-weights.js';
export {
  REDIRECT_PARAMETER_NAMES,
  REWRITE_RULES,
  SHORTENER_REGISTRABLE_DOMAINS,
  TRACKING_REGISTRABLE_DOMAINS,
  type RewriteRule,
} from './reference-lists.js';
export {
  MALFORMED_REASONS,
  URL_RISK_CLAIMS,
  URL_RISK_SCOPES,
  URL_RISK_SEVERITIES,
  URL_RISK_SIGNAL_CODES,
  type LinkAssessment,
  type LinkCandidate,
  type MalformedReason,
  type UrlRiskBatch,
  type UrlRiskClaim,
  type UrlRiskScope,
  type UrlRiskSeverity,
  type UrlRiskSignal,
  type UrlRiskSignalCode,
} from './types.js';
