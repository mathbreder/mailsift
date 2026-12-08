/**
 * Settings storage layer for the optional automatic actions
 * (move-to-Junk / mark-as-junk), separate from `ai_settings` and
 * `auto_analysis_settings` to keep concerns independent.
 */

import { logger } from '../../shared/logger.js';
import {
  isAutomaticActionsSettings,
  normalizeAutomaticActionsSettings,
  type AutomaticActionsSettings,
} from '../../domain/automatic-actions.js';
import { runExclusive } from '../scheduling/analysis-stage-lock.js';
import { securityPolicyGeneration } from './security-policy-generation.js';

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
      if (data === undefined) {
        return {
          ...DEFAULT_AUTOMATIC_ACTIONS_SETTINGS,
          moveClassifications: [],
          markJunkClassifications: [],
        };
      }
      if (!isAutomaticActionsSettings(data)) {
        log.warn('Invalid automatic actions settings; actions remain disabled.');
        return {
          ...DEFAULT_AUTOMATIC_ACTIONS_SETTINGS,
          moveClassifications: [],
          markJunkClassifications: [],
        };
      }
      return normalizeAutomaticActionsSettings(data);
    } catch (error) {
      log.error('Failed to read automatic actions settings:', error);
      return { ...DEFAULT_AUTOMATIC_ACTIONS_SETTINGS };
    }
  },

  async save(settings: AutomaticActionsSettings): Promise<void> {
    if (!isAutomaticActionsSettings(settings)) {
      throw new Error('Invalid automatic actions settings.');
    }
    try {
      await runExclusive('security-policy-effects', async () => {
        securityPolicyGeneration.invalidate();
        await browser.storage.local.set({ [STORAGE_KEY]: normalizeAutomaticActionsSettings(settings) });
      });
      log.info('Automatic actions settings saved.');
    } catch (error) {
      log.error('Failed to save automatic actions settings:', error);
      throw error;
    }
  },
};
