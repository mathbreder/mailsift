/**
 * Settings storage layer for the scheduled automatic analysis queue.
 *
 * Persists user settings in Thunderbird's `storage.local` under the key
 * `auto_analysis_settings`, separate from `ai_settings` (provider/model
 * config) to keep concerns independent.
 */

import { logger } from '../../shared/logger.js';

const log = logger.scoped('settings');

/** A monitored folder, identified by account + path. */
export interface MonitoredFolder {
  accountId: string;
  folderPath: string;
}

/** Persisted settings for the scheduled automatic analysis queue. */
export interface AutoAnalysisSettings {
  /** Turns the scheduled queue on/off. */
  enabled: boolean;
  /** Start of the daily analysis window, "HH:MM" (24h, local time). */
  startTime: string;
  /** End of the daily analysis window, "HH:MM" (24h, local time). */
  endTime: string;
  /** Active weekdays: 0 = Sunday .. 6 = Saturday. */
  activeDays: number[];
  /** Max emails processed per daily window ("run"). */
  batchLimitPerRun: number;
  /** Minimum seconds between processing one email and the next. */
  intervalBetweenAnalysesSeconds: number;
  /** Folders monitored in addition to each account's Inbox. */
  folders: MonitoredFolder[];
}

const STORAGE_KEY = 'auto_analysis_settings';

export const DEFAULT_AUTO_ANALYSIS_SETTINGS: AutoAnalysisSettings = {
  enabled: false,
  startTime: '08:00',
  endTime: '18:00',
  activeDays: [0, 1, 2, 3, 4, 5, 6],
  batchLimitPerRun: 20,
  intervalBetweenAnalysesSeconds: 30,
  folders: [],
};

/**
 * Repository for auto-analysis settings.
 *
 * All methods are resilient to missing or corrupt storage.
 */
export const autoAnalysisSettingsRepo = {
  async get(): Promise<AutoAnalysisSettings> {
    try {
      const result = await browser.storage.local.get(STORAGE_KEY);
      const data = result[STORAGE_KEY];
      if (!data || typeof data !== 'object') {
        return { ...DEFAULT_AUTO_ANALYSIS_SETTINGS };
      }
      return { ...DEFAULT_AUTO_ANALYSIS_SETTINGS, ...data };
    } catch (error) {
      log.error('Failed to read auto-analysis settings:', error);
      return { ...DEFAULT_AUTO_ANALYSIS_SETTINGS };
    }
  },

  async save(settings: AutoAnalysisSettings): Promise<void> {
    try {
      await browser.storage.local.set({ [STORAGE_KEY]: settings });
      log.info('Auto-analysis settings saved.');
    } catch (error) {
      log.error('Failed to save auto-analysis settings:', error);
      throw error;
    }
  },
};
