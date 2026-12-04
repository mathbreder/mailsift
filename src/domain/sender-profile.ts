/**
 * Domain model + pure update logic for per-sender behavioral memory
 * (sub-projeto 3). Populated from every successful security analysis
 * (`AnalyzeEmailSecurityUseCase`) and consulted by
 * `detectSecuritySignals` to compare a new message against that
 * specific sender's own history, not just generic rules.
 *
 * Hardening (MS-14):
 * - Only non-suspicious messages feed the behavioral baseline (`shouldUpdateBaseline`).
 * - Each profile remembers recently recorded message ids, so reanalysing the
 *   same message never changes its counters (`recordObservation`).
 * - Trust flags are scoped: addresses and domains carry their own flags, and a
 *   domain flag never grants trust to an address (`resolveTrustScope`).
 * - Trust never removes critical evidence (`applyTrustFlags`).
 *
 * SECURITY: only ever stores domain, display names, link domains, and
 * attachment extensions — never email body text or AI verdict text.
 */

import { extractEmailAddress } from './email-address.js';
import { ESCALATION_SCORE_FLOOR } from './security-signal-detector.js';
import type { DetectedSignal } from './security-verdict.js';

export interface SenderProfile {
  domain: string;
  displayNames: readonly string[];
  firstSeenAt: string;
  lastSeenAt: string;
  messageCount: number;
  usualLinkDomains: readonly string[];
  usualAttachmentTypes: readonly string[];
  /** 0-100 moving average of past riskScores — lower is more trustworthy. */
  averageRiskScore: number;
  userMarkedTrusted: boolean;
  userMarkedBlocked: boolean;
  /** Message ids already folded into this profile (most recent last, bounded). Absent on profiles stored before MS-14. */
  recordedMessageIds?: readonly string[];
}

/** The subset of a detected signal needed to judge it as evidence. */
export type BaselineSignal = Pick<DetectedSignal, 'code' | 'severity'>;

/** Evidence describing how suspicious one message is. */
export interface BaselineEvidence {
  riskScore: number;
  signals?: readonly BaselineSignal[];
}

/** One security-analysis observation folded into a sender's profile. */
export interface SenderObservation extends BaselineEvidence {
  domain: string;
  displayName?: string;
  linkDomains: readonly string[];
  attachmentTypes: readonly string[];
  /** Stable id of the analysed message; repeated ids are recorded only once. */
  messageId?: string;
}

/** Trust marks for one address or one domain. */
export type TrustFlagState = Partial<Pick<SenderProfile, 'userMarkedTrusted' | 'userMarkedBlocked'>> | undefined;

/** Trust marks keyed by normalized address (`byAddress`) or by domain (`byDomain`). */
export type TrustFlagIndex = Readonly<Record<string, TrustFlagState>>;

/** Outcome of resolving the trust flags that apply to one address. */
export interface TrustResolution {
  scope: 'address' | 'domain' | 'none';
  trusted: boolean;
  blocked: boolean;
  /** Informational only: the address's domain carries a trusted mark. Never grants trust by itself. */
  domainTrusted: boolean;
}

/** Outcome of folding an observation into a profile. */
export interface RecordOutcome {
  profile: SenderProfile | undefined;
  applied: boolean;
  reason: 'recorded' | 'duplicate' | 'suspicious' | 'invalid';
}

/** Max number of distinct display names/link domains/attachment types remembered per profile. */
const MAX_TRACKED_VALUES = 10;

/** Max number of message ids remembered per profile for reanalysis dedup. */
const MAX_RECORDED_MESSAGE_IDS = 50;

/** Signal ids that count as critical evidence regardless of their severity. */
export const CRITICAL_EVIDENCE_CODES: readonly string[] = [
  'auth_dmarc_fail',
  'brand_lookalike',
  'punycode_domain',
];

/** Low-severity behavioral signals that a trusted sender may suppress. */
export const TRUST_SUPPRESSIBLE_CODES: readonly string[] = [
  'first_contact',
  'known_trusted_sender',
  'unusual_link_domain',
  'unusual_attachment_type',
];

const CRITICAL_SEVERITIES: readonly string[] = ['high', 'critical'];

const RESERVED_DOMAIN_KEYS: readonly string[] = ['__proto__', 'constructor', 'prototype'];

/** Appends new values not already present, capped at MAX_TRACKED_VALUES total. */
function mergeUnique(existing: readonly string[], seen: readonly string[]): string[] {
  const merged = [...existing];
  for (const value of seen) {
    if (value && !merged.includes(value)) {
      merged.push(value);
    }
  }
  return merged.slice(0, MAX_TRACKED_VALUES);
}

/**
 * Whether a signal is critical evidence: severity high or critical, or one of
 * `CRITICAL_EVIDENCE_CODES`. A malformed signal is treated as critical so that
 * the check fails closed.
 */
export function isCriticalSignal(signal: BaselineSignal | null | undefined): boolean {
  if (!signal || typeof signal !== 'object') return true;
  return CRITICAL_SEVERITIES.includes(signal.severity) || CRITICAL_EVIDENCE_CODES.includes(signal.code);
}

/**
 * Decides whether a message may contribute to its sender's behavioral
 * baseline. Returns false when the evidence carries any critical flag
 * (see `isCriticalSignal`), when its riskScore is at or above
 * `ESCALATION_SCORE_FLOOR`, or when the evidence is malformed (fail closed).
 */
export function shouldUpdateBaseline(evidence: BaselineEvidence | null | undefined): boolean {
  if (!evidence || typeof evidence !== 'object') return false;
  if (!Number.isFinite(evidence.riskScore)) return false;
  if (evidence.riskScore >= ESCALATION_SCORE_FLOOR) return false;
  const signals = Array.isArray(evidence.signals) ? evidence.signals : [];
  return !signals.some((signal) => isCriticalSignal(signal));
}

/** Creates a brand-new profile from a sender's first observed message. */
export function createSenderProfile(observation: SenderObservation): SenderProfile {
  const now = new Date().toISOString();
  return {
    domain: observation.domain,
    displayNames: observation.displayName ? [observation.displayName] : [],
    firstSeenAt: now,
    lastSeenAt: now,
    messageCount: 1,
    usualLinkDomains: mergeUnique([], observation.linkDomains),
    usualAttachmentTypes: mergeUnique([], observation.attachmentTypes),
    averageRiskScore: observation.riskScore,
    userMarkedTrusted: false,
    userMarkedBlocked: false,
  };
}

/**
 * Folds a new observation into an existing profile.
 * `averageRiskScore` is an incremental moving average — no history
 * array is kept, so storage stays O(1) per sender regardless of
 * message volume: newAvg = oldAvg + (newScore - oldAvg) / messageCount.
 */
export function updateSenderProfile(
  profile: SenderProfile,
  observation: SenderObservation
): SenderProfile {
  const messageCount = profile.messageCount + 1;
  const averageRiskScore =
    profile.averageRiskScore + (observation.riskScore - profile.averageRiskScore) / messageCount;

  return {
    ...profile,
    displayNames: mergeUnique(profile.displayNames, observation.displayName ? [observation.displayName] : []),
    lastSeenAt: new Date().toISOString(),
    messageCount,
    usualLinkDomains: mergeUnique(profile.usualLinkDomains, observation.linkDomains),
    usualAttachmentTypes: mergeUnique(profile.usualAttachmentTypes, observation.attachmentTypes),
    averageRiskScore,
  };
}

function isRecordableDomain(domain: unknown): domain is string {
  return typeof domain === 'string' && domain.length > 0 && !RESERVED_DOMAIN_KEYS.includes(domain);
}

function appendRecordedMessageId(
  existing: readonly string[] | undefined,
  messageId: string | undefined
): string[] {
  const ids = [...(existing ?? [])];
  if (messageId && !ids.includes(messageId)) {
    ids.push(messageId);
  }
  return ids.slice(-MAX_RECORDED_MESSAGE_IDS);
}

/**
 * Single entry point for folding an observation into a sender's baseline.
 *
 * Checks run in this order, and the first match decides the outcome:
 * 1. `invalid`: the observation has no usable domain. Nothing changes.
 * 2. `duplicate`: `messageId` was already recorded for this profile. Nothing changes.
 * 3. `suspicious`: `shouldUpdateBaseline` rejects the evidence. Nothing changes,
 *    and a suspicious first contact does not create a baseline at all.
 * 4. `recorded`: the observation is folded in and its message id is remembered.
 *
 * Observations without a `messageId` cannot be deduplicated; they are
 * recorded every time they are passed in.
 */
export function recordObservation(
  existing: SenderProfile | undefined,
  observation: SenderObservation
): RecordOutcome {
  if (!observation || !isRecordableDomain(observation.domain)) {
    return { profile: existing, applied: false, reason: 'invalid' };
  }

  const messageId =
    typeof observation.messageId === 'string' && observation.messageId.length > 0
      ? observation.messageId
      : undefined;

  if (messageId && existing?.recordedMessageIds?.includes(messageId)) {
    return { profile: existing, applied: false, reason: 'duplicate' };
  }

  if (!shouldUpdateBaseline(observation)) {
    return { profile: existing, applied: false, reason: 'suspicious' };
  }

  const next = existing ? updateSenderProfile(existing, observation) : createSenderProfile(observation);
  return {
    profile: {
      ...next,
      recordedMessageIds: appendRecordedMessageId(existing?.recordedMessageIds, messageId),
    },
    applied: true,
    reason: 'recorded',
  };
}

/**
 * Normalizes an address for use as a trust key: strips display names, trims,
 * and lowercases. Returns an empty string for anything that is not a
 * `local@domain` address (missing, non-string, or malformed).
 */
export function normalizeTrustAddress(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const address = extractEmailAddress(raw);
  const at = address.lastIndexOf('@');
  if (at <= 0 || at === address.length - 1) return '';
  return address;
}

function domainPartOf(normalizedAddress: string): string {
  const at = normalizedAddress.lastIndexOf('@');
  return at === -1 ? '' : normalizedAddress.slice(at + 1);
}

function flagsFor(index: TrustFlagIndex | null | undefined, key: string): TrustFlagState {
  if (!key || !index || typeof index !== 'object' || !Object.hasOwn(index, key)) return undefined;
  const entry = index[key];
  return entry && typeof entry === 'object' ? entry : undefined;
}

/**
 * Resolves which trust marks apply to one address. Address and domain flags
 * are stored and queried separately. Precedence, first match wins:
 *
 * 1. Address-level blocked → `blocked`, scope `address`.
 * 2. Address-level trusted → `trusted`, scope `address`.
 * 3. Domain-level blocked → `blocked`, scope `domain`. Blocking is the
 *    conservative direction, so it applies to every address on the domain.
 * 4. Otherwise → not trusted, scope `none`. A domain-level trusted mark is
 *    reported in `domainTrusted` but never makes this address trusted: trust
 *    must be granted to the address itself.
 *
 * Malformed or missing addresses resolve to "no marks" and never throw.
 */
export function resolveTrustScope(
  address: string | null | undefined,
  profileByAddress: TrustFlagIndex | null | undefined,
  profileByDomain: TrustFlagIndex | null | undefined
): TrustResolution {
  const normalized = normalizeTrustAddress(address);
  const addressFlags = flagsFor(profileByAddress, normalized);
  const domainFlags = flagsFor(profileByDomain, domainPartOf(normalized));
  const domainTrusted = domainFlags?.userMarkedTrusted === true;

  if (addressFlags?.userMarkedBlocked === true) {
    return { scope: 'address', trusted: false, blocked: true, domainTrusted };
  }
  if (addressFlags?.userMarkedTrusted === true) {
    return { scope: 'address', trusted: true, blocked: false, domainTrusted };
  }
  if (domainFlags?.userMarkedBlocked === true) {
    return { scope: 'domain', trusted: false, blocked: true, domainTrusted };
  }
  return { scope: 'none', trusted: false, blocked: false, domainTrusted };
}

function isSuppressibleSignal(signal: BaselineSignal): boolean {
  return !isCriticalSignal(signal) && TRUST_SUPPRESSIBLE_CODES.includes(signal.code);
}

/**
 * Applies a trust resolution to a list of signals. Only when `trust.trusted`
 * is true does it remove signals, and only those in `TRUST_SUPPRESSIBLE_CODES`
 * that are not critical (see `isCriticalSignal`). Every other signal is kept,
 * including all high or critical severities and the DMARC, lookalike and
 * punycode signals. Blocked or unknown trust never removes anything.
 * Returns a new array; the input is not mutated.
 */
export function applyTrustFlags<T extends BaselineSignal>(
  signals: readonly T[] | null | undefined,
  trust: Pick<TrustResolution, 'trusted'> | null | undefined
): T[] {
  if (!Array.isArray(signals)) return [];
  if (trust?.trusted !== true) return [...signals];
  return signals.filter((signal) => !isSuppressibleSignal(signal));
}
