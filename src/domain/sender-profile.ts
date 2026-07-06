/**
 * Domain model + pure update logic for per-sender behavioral memory
 * (sub-projeto 3). Populated from every successful security analysis
 * (`AnalyzeEmailSecurityUseCase`) and consulted by
 * `detectSecuritySignals` to compare a new message against that
 * specific sender's own history, not just generic rules.
 *
 * SECURITY: only ever stores domain, display names, link domains, and
 * attachment extensions — never email body text or AI verdict text.
 */

/** Max number of distinct display names/link domains/attachment types remembered per profile. */
const MAX_TRACKED_VALUES = 10;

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
}

/** One security-analysis observation folded into a sender's profile. */
export interface SenderObservation {
  domain: string;
  displayName?: string;
  riskScore: number;
  linkDomains: readonly string[];
  attachmentTypes: readonly string[];
}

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
