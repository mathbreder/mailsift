/**
 * Settings storage layer for the optional external threat-intelligence
 * lookup (VirusTotal / urlscan.io).
 *
 * Persisted separately from `ai_settings` and `auto_analysis_settings`
 * to keep concerns independent, same convention as the other settings
 * repositories in this directory.
 */

import { logger } from '../../shared/logger.js';

const log = logger.scoped('settings');

/** Persisted settings for the threat-intel lookup feature. */
export interface ThreatIntelSettings {
  /** Turns the feature on/off. Also gates the optional host permission. */
  enabled: boolean;
  /** VirusTotal requires the user's own free-tier API key; urlscan search does not. */
  virusTotalApiKey?: string;
}

const STORAGE_KEY = 'threat_intel_settings';

export const DEFAULT_THREAT_INTEL_SETTINGS: ThreatIntelSettings = {
  enabled: false,
  virusTotalApiKey: undefined,
};

/**
 * Repository for threat-intel settings.
 * All methods are resilient to missing or corrupt storage.
 */
export const threatIntelSettingsRepo = {
  async get(): Promise<ThreatIntelSettings> {
    try {
      const result = await browser.storage.local.get(STORAGE_KEY);
      const data = result[STORAGE_KEY];
      if (!data || typeof data !== 'object') {
        return { ...DEFAULT_THREAT_INTEL_SETTINGS };
      }
      return { ...DEFAULT_THREAT_INTEL_SETTINGS, ...data };
    } catch (error) {
      log.error('Failed to read threat intel settings:', error);
      return { ...DEFAULT_THREAT_INTEL_SETTINGS };
    }
  },

  async save(settings: ThreatIntelSettings): Promise<void> {
    try {
      await browser.storage.local.set({ [STORAGE_KEY]: settings });
      log.info('Threat intel settings saved.');
    } catch (error) {
      log.error('Failed to save threat intel settings:', error);
      throw error;
    }
  },
};
