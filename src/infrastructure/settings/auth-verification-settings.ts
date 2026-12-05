/**
 * Settings storage for sender-authentication verification (SPF/DKIM/DMARC).
 *
 * Only `Authentication-Results` headers added by the `authserv-id`s listed
 * here are trusted. Empty by default, which keeps the check off until the
 * user names their own mail server.
 */

import { logger } from '../../shared/logger.js';

const log = logger.scoped('settings');

export interface AuthVerificationSettings {
  trustedAuthServIds: string[];
}

const STORAGE_KEY = 'auth_verification_settings';

export const DEFAULT_AUTH_VERIFICATION_SETTINGS: AuthVerificationSettings = {
  trustedAuthServIds: [],
};

export const authVerificationSettingsRepo = {
  async get(): Promise<AuthVerificationSettings> {
    try {
      const result = await browser.storage.local.get(STORAGE_KEY);
      const data = result[STORAGE_KEY] as Partial<AuthVerificationSettings> | undefined;
      if (!data || typeof data !== 'object') {
        return { ...DEFAULT_AUTH_VERIFICATION_SETTINGS, trustedAuthServIds: [] };
      }
      const ids: unknown[] = Array.isArray(data.trustedAuthServIds) ? data.trustedAuthServIds : [];
      return { trustedAuthServIds: ids.filter((id: unknown): id is string => typeof id === 'string') };
    } catch (error) {
      log.error('Failed to read auth verification settings:', error);
      return { ...DEFAULT_AUTH_VERIFICATION_SETTINGS, trustedAuthServIds: [] };
    }
  },

  async save(settings: AuthVerificationSettings): Promise<void> {
    try {
      await browser.storage.local.set({ [STORAGE_KEY]: settings });
      log.info('Auth verification settings saved.');
    } catch (error) {
      log.error('Failed to save auth verification settings:', error);
      throw error;
    }
  },
};
