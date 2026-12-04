/**
 * Settings storage layer for AI provider configuration.
 *
 * Persists user settings in Thunderbird's `storage.local` under the key
 * `ai_settings`. Supports multiple AI providers (Ollama, OpenRouter,
 * DeepSeek) with per-provider defaults.
 *
 * SECURITY: All data stays local to the user's machine.
 * API keys are stored in the extension's isolated `storage.local`,
 * inaccessible to other extensions.
 */

import { logger } from '../../shared/logger.js';
import { sanitizeStoredBaseUrl } from '../../shared/redaction.js';

/** Supported AI providers. */
export type AiProvider = 'ollama' | 'openrouter' | 'deepseek';

/** Transport mode (currently only relevant for Ollama). */
export type TransportMode = 'standard' | 'integrated';

/** Persisted AI settings. */
export interface AiSettings {
  /** Selected provider. */
  provider: AiProvider;
  /** Base URL of the provider API. */
  baseUrl: string;
  /** Model name to use. */
  model: string;
  /** API key (optional — not used by Ollama). */
  apiKey?: string;
  /** Request timeout in seconds. */
  timeout: number;
  /** Transport mode for Ollama (ignored for other providers). */
  transportMode: TransportMode;
  /**
   * The user's own email addresses (across accounts/aliases). Used to
   * tell the AI whether a classified email was addressed directly to
   * the user, versus e.g. a mailing list or a forward.
   */
  myEmails: string[];
}

/** Storage key used for the settings object. */
const STORAGE_KEY = 'ai_settings';

/** Default settings applied on first run or after reset. */
export const DEFAULT_SETTINGS: AiSettings = {
  provider: 'ollama',
  baseUrl: 'http://127.0.0.1:11434',
  model: '',
  apiKey: undefined,
  timeout: 300,
  transportMode: 'standard',
  myEmails: [],
};

/**
 * Returns default base URL for a given provider.
 */
export function getProviderDefaults(provider: AiProvider): {
  baseUrl: string;
  transportMode: TransportMode;
} {
  switch (provider) {
    case 'ollama':
      return { baseUrl: 'http://127.0.0.1:11434', transportMode: 'standard' };
    case 'openrouter':
      return { baseUrl: 'https://openrouter.ai/api/v1', transportMode: 'standard' };
    case 'deepseek':
      return { baseUrl: 'https://api.deepseek.com', transportMode: 'standard' };
  }
}

/**
 * Repository for AI settings.
 *
 * All methods are resilient to missing or corrupt storage.
 */
export const settingsRepo = {
  /**
   * Reads settings from storage.local.
   * Returns defaults when no settings have been saved yet.
   */
  async get(): Promise<AiSettings> {
    try {
      const result = await browser.storage.local.get(STORAGE_KEY);
      const data = result[STORAGE_KEY];
      if (!data || typeof data !== 'object') {
        return { ...DEFAULT_SETTINGS };
      }
      const merged: AiSettings = { ...DEFAULT_SETTINGS, ...data };
      const sanitizedUrl = sanitizeStoredBaseUrl(merged.baseUrl);
      if (sanitizedUrl !== merged.baseUrl) {
        merged.baseUrl = sanitizedUrl;
        try {
          await browser.storage.local.set({ [STORAGE_KEY]: merged });
          logger.info('AI settings base URL normalized for storage.');
        } catch (error) {
          logger.error('Failed to write back normalized AI settings:', error);
        }
      }
      return merged;
    } catch (error) {
      logger.error('Failed to read AI settings:', error);
      return { ...DEFAULT_SETTINGS };
    }
  },

  /**
   * Persists settings to storage.local.
   */
  async save(settings: AiSettings): Promise<void> {
    try {
      const toStore = { ...settings, baseUrl: sanitizeStoredBaseUrl(settings.baseUrl) };
      await browser.storage.local.set({ [STORAGE_KEY]: toStore });
      logger.info('AI settings saved.');
    } catch (error) {
      logger.error('Failed to save AI settings:', error);
      throw error;
    }
  },

  /**
   * Resets all settings to defaults and removes them from storage.
   */
  async reset(): Promise<void> {
    try {
      await browser.storage.local.remove(STORAGE_KEY);
      logger.info('AI settings reset to defaults.');
    } catch (error) {
      logger.error('Failed to reset AI settings:', error);
      throw error;
    }
  },
};
