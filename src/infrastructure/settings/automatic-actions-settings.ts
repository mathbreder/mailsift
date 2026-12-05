/**
 * Settings storage layer for the optional automatic actions
 * (move-to-Junk / mark-as-junk), separate from `ai_settings` and
 * `auto_analysis_settings` to keep concerns independent.
 */

import { logger } from '../../shared/logger.js';
import type { AutomaticActionsSettings } from '../../domain/automatic-actions.js';

const log = logger.scoped('settings');

const STORAGE_KEY = 'automatic_actions_settings';

export const DEFAULT_AUTOMATIC_ACTIONS_SETTINGS: AutomaticActionsSettings = {
  moveEnabled: false,
  moveClassifications: [],
  markJunkEnabled: false,
  markJunkClassifications: [],
};

/**
 * Repository for automatic-actions settings.
 *
 * All methods are resilient to missing or corrupt storage.
 */
export const automaticActionsSettingsRepo = {
  async get(): Promise<AutomaticActionsSettings> {
    try {
      const result = await browser.storage.local.get(STORAGE_KEY);
      const data = result[STORAGE_KEY];
      if (!data || typeof data !== 'object') {
        return { ...DEFAULT_AUTOMATIC_ACTIONS_SETTINGS };
      }
      return { ...DEFAULT_AUTOMATIC_ACTIONS_SETTINGS, ...data };
    } catch (error) {
      log.error('Failed to read automatic actions settings:', error);
      return { ...DEFAULT_AUTOMATIC_ACTIONS_SETTINGS };
    }
  },

  async save(settings: AutomaticActionsSettings): Promise<void> {
    try {
      await browser.storage.local.set({ [STORAGE_KEY]: settings });
      log.info('Automatic actions settings saved.');
    } catch (error) {
      log.error('Failed to save automatic actions settings:', error);
      throw error;
    }
  },
};
