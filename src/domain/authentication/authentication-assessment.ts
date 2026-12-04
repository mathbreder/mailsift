/**
 * Trust-aware assessment of the SPF, DKIM and DMARC results recorded by the
 * receiving server in `Authentication-Results` (RFC 8601).
 *
 * Trust rules:
 * - Only the topmost header whose `authserv-id` is in `trustedAuthServIds` is
 *   used. Headers from other servers are ignored, so an injected header cannot
 *   pick the result.
 * - With no configured trusted identifier, or no trusted header, every
 *   mechanism is `unknown`. Missing evidence is never reported as `not_detected`.
 *
 * Unknown rule: a mechanism is `unknown` exactly when `unknownReason` is set.
 * Its `outcome` is then `unknown`, so no caller has to re-check the reason.
 *
 * ARC headers are only reported as context (`arc.present`). They never change
 * any outcome or the evidence status.
 */

import type { PublicSuffixLookup } from '../domain/public-suffix.js';
import {
  parseAuthenticationResults,
  type AuthenticationResultsEntry,
  type AuthMethodResult,
} from '../mime/authentication-results.js';
import {
  SECURITY_EVIDENCE_SCHEMA_VERSION,
  type EvidenceStatus,
  type SecurityEvidence,
} from '../security-evidence/evidence.js';
import { LEGACY_EVIDENCE_CALIBRATION } from '../security-evidence/legacy-adapter.js';
import { getSecurityRule } from '../security-evidence/rule-registry.js';
import {
  checkAlignment,
  domainOfMailbox,
  resolveAlignmentDomain,
  type AlignmentDomain,
  type AlignmentResult,
} from './alignment.js';
import {
  normalizeAuthOutcome,
  type AuthMechanism,
  type AuthOutcome,
} from './authentication-outcome.js';

/** Maximum number of trusted `authserv-id` values considered from configuration. */
export const MAX_TRUSTED_AUTHSERV_IDS = 10;

const MAX_AUTHSERV_ID_LENGTH = 254;

export type AuthenticationUnknownReason =
  | 'no_trusted_authserv_configured'
  | 'no_trusted_header'
  | 'method_missing'
  | 'unrecognized_result'
  | 'evaluation_error'
  | 'invalid_from_domain'
  | 'dmarc_header_from_mismatch';

export interface MechanismAssessment {
  readonly mechanism: AuthMechanism;
  readonly outcome: AuthOutcome;
  /** Set exactly when the mechanism is `unknown`. */
  readonly unknownReason?: AuthenticationUnknownReason;
  /** Normalized domain the result was bound to: `smtp.mailfrom`/`smtp.helo`, `header.d` or `header.from`. */
  readonly identityDomain?: string;
  /** Alignment with the visible From domain. Present for `spf` and `dkim` only. */
  readonly alignment?: AlignmentResult;
}

export type TrustAssessment =
  | { readonly trustedHeaderFound: true; readonly authServId: string }
  | {
      readonly trustedHeaderFound: false;
      readonly unknownReason: AuthenticationUnknownReason;
    };

export interface AuthenticationAssessment {
  readonly trust: TrustAssessment;
  readonly spf: MechanismAssessment;
  /** One entry per DKIM result in the trusted header, in header order. */
  readonly dkim: readonly MechanismAssessment[];
  readonly dmarc: MechanismAssessment;
  /** True when SPF or a DKIM signature passed and is aligned with the From domain. */
  readonly alignedPass: boolean;
  readonly arc: { readonly present: boolean };
  readonly evidence: SecurityEvidence;
}

export interface AuthenticationAssessmentInput {
  /** `Authentication-Results` header values, topmost first. Non-arrays are treated as empty. */
  readonly authenticationResults: readonly unknown[] | null | undefined;
  /** `authserv-id` values of the receiving server(s) this account trusts. */
  readonly trustedAuthServIds: readonly string[];
  /** Visible From domain of the message. */
  readonly fromDomain: string | null | undefined;
  readonly lookup: PublicSuffixLookup;
  /** Caller-supplied forwarding context. Lowers the phishing confidence of a DMARC fail. */
  readonly forwarded?: boolean;
  /** Whether an ARC header set is present. Context only. */
  readonly arcPresent?: boolean;
}

type TrustSelection =
  | { readonly found: true; readonly entry: AuthenticationResultsEntry }
  | { readonly found: false; readonly reason: AuthenticationUnknownReason };

export function assessAuthentication(input: AuthenticationAssessmentInput): AuthenticationAssessment {
  const { lookup } = input;
  const fromDomain = resolveAlignmentDomain(input.fromDomain, lookup);
  const selection = selectTrustedEntry(
    parseAuthenticationResults(input.authenticationResults),
    normalizeTrustedIds(input.trustedAuthServIds)
  );

  const spf = assessSpf(selection, fromDomain, lookup);
  const dkim = assessDkim(selection, fromDomain, lookup);
  const dmarc = assessDmarc(selection, fromDomain, lookup);
  const alignedPass =
    (spf.outcome === 'pass' && spf.alignment === 'aligned') ||
    dkim.some((signature) => signature.outcome === 'pass' && signature.alignment === 'aligned');

  return {
    trust: selection.found
      ? { trustedHeaderFound: true, authServId: selection.entry.authServId }
      : { trustedHeaderFound: false, unknownReason: selection.reason },
    spf,
    dkim,
    dmarc,
    alignedPass,
    arc: { present: input.arcPresent === true },
    evidence: buildDmarcEvidence(dmarc, input.forwarded === true),
  };
}

function normalizeTrustedIds(ids: readonly string[]): ReadonlySet<string> {
  const normalized = new Set<string>();
  if (!Array.isArray(ids)) return normalized;

  for (const id of ids.slice(0, MAX_TRUSTED_AUTHSERV_IDS)) {
    if (typeof id !== 'string') continue;
    const value = id.trim().toLowerCase();
    if (value.length > 0 && value.length <= MAX_AUTHSERV_ID_LENGTH) normalized.add(value);
  }
  return normalized;
}

function selectTrustedEntry(
  entries: readonly AuthenticationResultsEntry[],
  trusted: ReadonlySet<string>
): TrustSelection {
  if (trusted.size === 0) return { found: false, reason: 'no_trusted_authserv_configured' };

  const entry = entries.find((candidate) => trusted.has(candidate.authServId));
  return entry ? { found: true, entry } : { found: false, reason: 'no_trusted_header' };
}

function unknownMechanism(
  mechanism: AuthMechanism,
  reason: AuthenticationUnknownReason
): MechanismAssessment {
  return { mechanism, outcome: 'unknown', unknownReason: reason };
}

function resultOf(
  mechanism: AuthMechanism,
  method: AuthMethodResult
): { outcome: AuthOutcome; unknownReason?: AuthenticationUnknownReason } {
  const normalized = normalizeAuthOutcome(mechanism, method.result);
  if (normalized === 'evaluation_error') {
    return { outcome: 'unknown', unknownReason: 'evaluation_error' };
  }
  if (normalized === 'unknown') {
    return { outcome: 'unknown', unknownReason: 'unrecognized_result' };
  }
  return { outcome: normalized };
}

function assessSpf(
  selection: TrustSelection,
  fromDomain: AlignmentDomain | undefined,
  lookup: PublicSuffixLookup
): MechanismAssessment {
  if (!selection.found) return unknownMechanism('spf', selection.reason);
  const method = selection.entry.spf;
  if (method === undefined) return unknownMechanism('spf', 'method_missing');

  const identity = resolveAlignmentDomain(
    domainOfMailbox(method.properties['smtp.mailfrom']) ?? method.properties['smtp.helo'],
    lookup
  );
  return {
    mechanism: 'spf',
    ...resultOf('spf', method),
    identityDomain: identity?.ascii,
    alignment: checkAlignment(identity, fromDomain),
  };
}

function assessDkim(
  selection: TrustSelection,
  fromDomain: AlignmentDomain | undefined,
  lookup: PublicSuffixLookup
): MechanismAssessment[] {
  if (!selection.found) return [unknownMechanism('dkim', selection.reason)];
  if (selection.entry.dkim.length === 0) return [unknownMechanism('dkim', 'method_missing')];

  return selection.entry.dkim.map((method) => {
    const identity = resolveAlignmentDomain(method.properties['header.d'], lookup);
    return {
      mechanism: 'dkim',
      ...resultOf('dkim', method),
      identityDomain: identity?.ascii,
      alignment: checkAlignment(identity, fromDomain),
    };
  });
}

function assessDmarc(
  selection: TrustSelection,
  fromDomain: AlignmentDomain | undefined,
  lookup: PublicSuffixLookup
): MechanismAssessment {
  if (!selection.found) return unknownMechanism('dmarc', selection.reason);
  const method = selection.entry.dmarc;
  if (method === undefined) return unknownMechanism('dmarc', 'method_missing');

  const headerFromRaw = method.properties['header.from'];
  const headerFrom =
    headerFromRaw === undefined ? undefined : resolveAlignmentDomain(headerFromRaw, lookup);
  const { outcome, unknownReason } = resultOf('dmarc', method);

  let binding: AuthenticationUnknownReason | undefined;
  if (fromDomain === undefined) {
    binding = 'invalid_from_domain';
  } else if (headerFromRaw !== undefined && headerFrom?.ascii !== fromDomain.ascii) {
    binding = 'dmarc_header_from_mismatch';
  }

  const reason = binding ?? unknownReason;
  return {
    mechanism: 'dmarc',
    outcome: reason === undefined ? outcome : 'unknown',
    identityDomain: headerFrom?.ascii,
    unknownReason: reason,
  };
}

function buildDmarcEvidence(dmarc: MechanismAssessment, forwarded: boolean): SecurityEvidence {
  const rule = getSecurityRule('auth.dmarc_fail');
  const calibration = LEGACY_EVIDENCE_CALIBRATION[rule.id];
  const base = {
    schemaVersion: SECURITY_EVIDENCE_SCHEMA_VERSION,
    ruleId: rule.id,
    ruleVersion: rule.version,
    references: [...rule.references],
    legacySignalCode: rule.legacySignalCode,
  } as const;

  if (dmarc.unknownReason !== undefined) {
    return {
      ...base,
      status: 'unknown',
      detectionConfidence: 'unknown',
      phishingConfidence: 'unknown',
      falsePositiveRisk: calibration.falsePositiveRisk,
    };
  }

  const status: EvidenceStatus = dmarc.outcome === 'fail' ? 'detected' : 'not_detected';
  return {
    ...base,
    status,
    detectionConfidence: calibration.detectionConfidence,
    phishingConfidence: forwarded ? 'low' : calibration.phishingConfidence,
    falsePositiveRisk: forwarded ? 'high' : calibration.falsePositiveRisk,
  };
}
