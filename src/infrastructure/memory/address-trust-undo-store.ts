/**
 * Storage for the single most recent address-trust action, used by the
 * "Desfazer marca de endereço" context menu item (MS-14b, issue #36).
 *
 * Holds only the normalized address, the mark state it replaced (or null when
 * the address had no mark), and an ISO timestamp. It never stores message
 * content. Like the other memory repositories, it never throws.
 */

import { logger } from '../../shared/logger.js';

const log = logger.scoped('trust');

/** Storage key for the last address-trust action. */
const LAST_ACTION_KEY = 'sender_address_trust_last';

/** Trust and block marks on one address, as stored in `sender_address_trust`. */
export interface AddressTrustMarkState {
  userMarkedTrusted: boolean;
  userMarkedBlocked: boolean;
}

/** The last address-trust action and the mark state it replaced. */
export interface LastAddressTrustAction {
  address: string;
  previous: AddressTrustMarkState | null;
  timestamp: string;
}

function isMarkState(value: unknown): value is AddressTrustMarkState {
  if (!value || typeof value !== 'object') return false;
  const state = value as Partial<AddressTrustMarkState>;
  return typeof state.userMarkedTrusted === 'boolean' && typeof state.userMarkedBlocked === 'boolean';
}

function isLastAction(value: unknown): value is LastAddressTrustAction {
  if (!value || typeof value !== 'object') return false;
  const record = value as Partial<LastAddressTrustAction>;
  return (
    typeof record.address === 'string' &&
    typeof record.timestamp === 'string' &&
    (record.previous === null || isMarkState(record.previous))
  );
}

export const addressTrustUndoStore = {
  /** Returns the last action, or undefined when none is stored or the stored value is malformed. */
  async read(): Promise<LastAddressTrustAction | undefined> {
    try {
      const result = await browser.storage.local.get(LAST_ACTION_KEY);
      const data = result[LAST_ACTION_KEY];
      return isLastAction(data) ? data : undefined;
    } catch (error) {
      log.error('Failed to read last address trust action:', error);
      return undefined;
    }
  },

  /** Replaces the stored last action. Best-effort: logs and returns on storage failure. */
  async write(record: LastAddressTrustAction): Promise<void> {
    try {
      await browser.storage.local.set({ [LAST_ACTION_KEY]: record });
    } catch (error) {
      log.error('Failed to save last address trust action:', error);
    }
  },

  /** Removes the stored last action. Best-effort: logs and returns on storage failure. */
  async clear(): Promise<void> {
    try {
      await browser.storage.local.remove(LAST_ACTION_KEY);
    } catch (error) {
      log.error('Failed to clear last address trust action:', error);
    }
  },
};
