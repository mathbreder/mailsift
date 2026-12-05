/**
 * Persistent store of per-sender behavioral profiles — sub-projeto 3's
 * local memory. Keyed by domain (not by message or full address) so
 * lookups during analysis are O(1) and no email body content is ever
 * stored here (see `src/domain/sender-profile.ts`).
 *
 * Address-level trust marks live under their own storage key, so a user
 * marking one address never changes the domain profile and vice versa
 * (see `resolveTrustScope` in the domain layer).
 *
 * SECURITY: all data stays local to the user's machine via
 * `browser.storage.local`. Nothing is transmitted outside the extension.
 */

import { logger } from '../../shared/logger.js';
import {
  SenderProfile,
  SenderObservation,
  TrustFlagIndex,
  normalizeTrustAddress,
  recordObservation,
} from '../../domain/sender-profile.js';

const log = logger.scoped('sender-profile');

/** Maximum number of distinct sender profiles retained in storage. */
const MAX_PROFILES = 500;

/** Storage key used for the sender-profile map. */
const STORAGE_KEY = 'sender_profiles';

/** Maximum number of address-level trust marks retained in storage. */
const MAX_ADDRESS_FLAGS = 500;

/** Storage key used for the address-level trust map. */
const ADDRESS_TRUST_KEY = 'sender_address_trust';

type ProfileMap = Record<string, SenderProfile>;

interface AddressTrustEntry {
  userMarkedTrusted: boolean;
  userMarkedBlocked: boolean;
  updatedAt: string;
}

type AddressTrustMap = Record<string, AddressTrustEntry>;

async function readAll(): Promise<ProfileMap> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  return data && typeof data === 'object' ? (data as ProfileMap) : {};
}

async function writeAll(profiles: ProfileMap): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: profiles });
}

async function readAddressTrust(): Promise<AddressTrustMap> {
  const result = await browser.storage.local.get(ADDRESS_TRUST_KEY);
  const data = result[ADDRESS_TRUST_KEY];
  return data && typeof data === 'object' ? (data as AddressTrustMap) : {};
}

async function writeAddressTrust(flags: AddressTrustMap): Promise<void> {
  await browser.storage.local.set({ [ADDRESS_TRUST_KEY]: flags });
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

/** Evicts the address trust mark with the oldest `updatedAt` when over capacity. */
function evictOldestAddressFlagIfNeeded(flags: AddressTrustMap): void {
  const addresses = Object.keys(flags);
  if (addresses.length <= MAX_ADDRESS_FLAGS) return;

  const oldestAddress = addresses.reduce((oldest, address) =>
    new Date(flags[address].updatedAt).getTime() < new Date(flags[oldest].updatedAt).getTime()
      ? address
      : oldest
  );
  delete flags[oldestAddress];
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
    log.error(`Failed to update manual flag for sender "${domain}":`, error);
  }
}

async function setAddressFlag(
  address: string,
  flags: Pick<AddressTrustEntry, 'userMarkedTrusted' | 'userMarkedBlocked'>
): Promise<void> {
  const key = normalizeTrustAddress(address);
  if (!key) {
    log.warn('Ignored address trust update: malformed address.');
    return;
  }

  try {
    const flagsByAddress = await readAddressTrust();
    flagsByAddress[key] = { ...flags, updatedAt: new Date().toISOString() };
    evictOldestAddressFlagIfNeeded(flagsByAddress);
    await writeAddressTrust(flagsByAddress);
  } catch (error) {
    log.error('Failed to update address trust flag:', error);
  }
}

async function clearAddressFlag(address: string): Promise<void> {
  const key = normalizeTrustAddress(address);
  if (!key) {
    log.warn('Ignored address trust clear: malformed address.');
    return;
  }

  try {
    const flagsByAddress = await readAddressTrust();
    if (!Object.hasOwn(flagsByAddress, key)) return;
    delete flagsByAddress[key];
    await writeAddressTrust(flagsByAddress);
  } catch (error) {
    log.error('Failed to clear address trust flag:', error);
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
      log.error(`Failed to read sender profile for "${domain}":`, error);
      return undefined;
    }
  },

  /** Returns all known profiles (reserved for the future history screen — sub-projeto 4). */
  async getAll(): Promise<SenderProfile[]> {
    try {
      const profiles = await readAll();
      return Object.values(profiles);
    } catch (error) {
      log.error('Failed to read sender profiles:', error);
      return [];
    }
  },

  /**
   * Records a security-analysis observation for `observation.domain`.
   * The domain layer decides whether it counts (`recordObservation`):
   * suspicious messages and already-recorded message ids leave the stored
   * profile untouched, and nothing is written in those cases. Returns the
   * resulting profile, or undefined when no profile exists. Best-effort:
   * on storage failure, logs and returns undefined rather than throwing.
   */
  async upsert(observation: SenderObservation): Promise<SenderProfile | undefined> {
    try {
      const profiles = await readAll();
      const outcome = recordObservation(profiles[observation.domain], observation);
      if (!outcome.applied || !outcome.profile) {
        return outcome.profile;
      }

      profiles[observation.domain] = outcome.profile;
      evictOldestIfNeeded(profiles);
      await writeAll(profiles);
      return outcome.profile;
    } catch (error) {
      log.error(`Failed to save sender profile for "${observation.domain}":`, error);
      return undefined;
    }
  },

  /** Marks a domain as trusted, clearing any prior blocked flag. Does not touch address marks. */
  async markTrusted(domain: string): Promise<void> {
    await setManualFlag(domain, { userMarkedTrusted: true, userMarkedBlocked: false });
  },

  /** Marks a domain as blocked, clearing any prior trusted flag. Does not touch address marks. */
  async markBlocked(domain: string): Promise<void> {
    await setManualFlag(domain, { userMarkedTrusted: false, userMarkedBlocked: true });
  },

  /** Marks a single address as trusted, clearing any prior blocked mark on that address. */
  async markAddressTrusted(address: string): Promise<void> {
    await setAddressFlag(address, { userMarkedTrusted: true, userMarkedBlocked: false });
  },

  /** Marks a single address as blocked, clearing any prior trusted mark on that address. */
  async markAddressBlocked(address: string): Promise<void> {
    await setAddressFlag(address, { userMarkedTrusted: false, userMarkedBlocked: true });
  },

  /** Removes every mark on a single address (trusted and blocked), deleting its entry. Does not touch domain marks. */
  async clearAddressTrust(address: string): Promise<void> {
    await clearAddressFlag(address);
  },

  /**
   * Returns the address-level and domain-level trust indexes consumed by
   * `resolveTrustScope`. Never throws: on storage failure returns empty indexes.
   */
  async getTrustIndexes(): Promise<{ byAddress: TrustFlagIndex; byDomain: TrustFlagIndex }> {
    try {
      const [byAddress, byDomain] = await Promise.all([readAddressTrust(), readAll()]);
      return { byAddress, byDomain };
    } catch (error) {
      log.error('Failed to read sender trust flags:', error);
      return { byAddress: {}, byDomain: {} };
    }
  },
};
