/**
 * Persistent store of per-sender behavioral profiles — sub-projeto 3's
 * local memory. Keyed by domain (not by message or full address) so
 * lookups during analysis are O(1) and no email body content is ever
 * stored here (see `src/domain/sender-profile.ts`).
 *
 * SECURITY: all data stays local to the user's machine via
 * `browser.storage.local`. Nothing is transmitted outside the extension.
 */

import { logger } from '../../shared/logger.js';
import {
  SenderProfile,
  SenderObservation,
  createSenderProfile,
  updateSenderProfile,
} from '../../domain/sender-profile.js';

/** Maximum number of distinct sender profiles retained in storage. */
const MAX_PROFILES = 500;

/** Storage key used for the sender-profile map. */
const STORAGE_KEY = 'sender_profiles';

type ProfileMap = Record<string, SenderProfile>;

async function readAll(): Promise<ProfileMap> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  return data && typeof data === 'object' ? (data as ProfileMap) : {};
}

async function writeAll(profiles: ProfileMap): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: profiles });
}

/** Evicts the profile with the oldest `lastSeenAt` when over capacity. */
function evictOldestIfNeeded(profiles: ProfileMap): void {
  const domains = Object.keys(profiles);
  if (domains.length <= MAX_PROFILES) return;

  const oldestDomain = domains.reduce((oldest, domain) =>
    new Date(profiles[domain].lastSeenAt).getTime() < new Date(profiles[oldest].lastSeenAt).getTime()
      ? domain
      : oldest
  );
  delete profiles[oldestDomain];
}

async function setManualFlag(
  domain: string,
  flags: Pick<SenderProfile, 'userMarkedTrusted' | 'userMarkedBlocked'>
): Promise<void> {
  try {
    const profiles = await readAll();
    const now = new Date().toISOString();
    const existing = profiles[domain];

    profiles[domain] = existing
      ? { ...existing, ...flags }
      : {
          domain,
          displayNames: [],
          firstSeenAt: now,
          lastSeenAt: now,
          messageCount: 0,
          usualLinkDomains: [],
          usualAttachmentTypes: [],
          averageRiskScore: 0,
          ...flags,
        };

    await writeAll(profiles);
  } catch (error) {
    logger.error(`Failed to update manual flag for sender "${domain}":`, error);
  }
}

/**
 * Repository for per-sender behavioral profiles.
 * All methods are resilient to missing or corrupt storage and never
 * throw — a memory read/write failure must never block a security
 * analysis.
 */
export const senderProfileRepo = {
  /** Returns the profile for a domain, or undefined if never seen. */
  async get(domain: string): Promise<SenderProfile | undefined> {
    try {
      const profiles = await readAll();
      return profiles[domain];
    } catch (error) {
      logger.error(`Failed to read sender profile for "${domain}":`, error);
      return undefined;
    }
  },

  /** Returns all known profiles (reserved for the future history screen — sub-projeto 4). */
  async getAll(): Promise<SenderProfile[]> {
    try {
      const profiles = await readAll();
      return Object.values(profiles);
    } catch (error) {
      logger.error('Failed to read sender profiles:', error);
      return [];
    }
  },

  /**
   * Creates or updates the profile for `observation.domain` with a new
   * security-analysis observation. Best-effort: on storage failure,
   * logs and returns a profile computed in-memory (not persisted)
   * rather than throwing, so callers can always proceed.
   */
  async upsert(observation: SenderObservation): Promise<SenderProfile> {
    try {
      const profiles = await readAll();
      const existing = profiles[observation.domain];
      const updated = existing
        ? updateSenderProfile(existing, observation)
        : createSenderProfile(observation);

      profiles[observation.domain] = updated;
      evictOldestIfNeeded(profiles);
      await writeAll(profiles);
      return updated;
    } catch (error) {
      logger.error(`Failed to save sender profile for "${observation.domain}":`, error);
      return createSenderProfile(observation);
    }
  },

  /** Marks a domain as trusted, clearing any prior blocked flag. */
  async markTrusted(domain: string): Promise<void> {
    await setManualFlag(domain, { userMarkedTrusted: true, userMarkedBlocked: false });
  },

  /** Marks a domain as blocked, clearing any prior trusted flag. */
  async markBlocked(domain: string): Promise<void> {
    await setManualFlag(domain, { userMarkedTrusted: false, userMarkedBlocked: true });
  },
};
