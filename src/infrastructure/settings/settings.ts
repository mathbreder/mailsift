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
import type { LocalAiRuntime } from '../../domain/local-ai/index.js';
import type { PrivacyMode } from '../../domain/privacy-mode.js';

const log = logger.scoped('settings');

/** Supported AI providers. */
export type AiProvider = 'ollama' | 'openrouter' | 'deepseek';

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
  /**
   * The user's own email addresses (across accounts/aliases). Used to
   * tell the AI whether a classified email was addressed directly to
   * the user, versus e.g. a mailing list or a forward.
   */
  myEmails: string[];
  /**
   * Whether the security analysis may consult the AI complement. Absent or
   * `true` means on; `false` runs the deterministic verdict only (MS-17).
   */
  securityAiEnabled?: boolean;
  /**
   * Local runtime used when `provider` is `ollama`. Absent means `ollama`.
   * Chosen explicitly by the user; there is no automatic switch or failover.
   */
  runtime?: LocalAiRuntime;
  /**
   * Loopback base URL of llama-server, used only when `runtime` is
   * `llamacpp`. Absent means `http://127.0.0.1:8080`. Kept apart from
   * `baseUrl` so the Ollama setting is never reused for another runtime.
   */
  llamacppBaseUrl?: string;
  /**
   * Security and privacy mode (MS-20). Absent means the pre-MS-20 behavior:
   * `local` for the ollama provider, `external` for openrouter/deepseek.
   * An unrecognized stored value is read as `offline`.
   * Always interpret it through `resolveAiPolicy`, never directly.
   */
  privacyMode?: PrivacyMode;
  /**
   * Explicit authorization to send email content to an external provider.
   * Required in `external` mode; absent means not authorized, except for
   * settings saved before MS-20 that already used an external provider.
   */
  externalAiConsent?: boolean;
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
  myEmails: [],
  securityAiEnabled: true,
  runtime: 'ollama',
  llamacppBaseUrl: 'http://127.0.0.1:8080',
};

/**
 * Returns default base URL for a given provider.
 */
export function getProviderDefaults(provider: AiProvider): { baseUrl: string } {
  switch (provider) {
    case 'ollama':
      return { baseUrl: 'http://127.0.0.1:11434' };
    case 'openrouter':
      return { baseUrl: 'https://openrouter.ai/api/v1' };
    case 'deepseek':
      return { baseUrl: 'https://api.deepseek.com' };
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
      const merged: AiSettings & { transportMode?: unknown } = { ...DEFAULT_SETTINGS, ...data };
      const hasLegacyTransportMode = 'transportMode' in merged;
      delete merged.transportMode;
      const sanitizedUrl = sanitizeStoredBaseUrl(merged.baseUrl);
      const urlChanged = sanitizedUrl !== merged.baseUrl;
      if (urlChanged) {
        merged.baseUrl = sanitizedUrl;
      }
      if (urlChanged || hasLegacyTransportMode) {
        try {
          await browser.storage.local.set({ [STORAGE_KEY]: merged });
          log.info('AI settings normalized for storage.');
        } catch (error) {
          log.error('Failed to write back normalized AI settings:', error);
        }
      }
      return merged;
    } catch (error) {
      log.error('Failed to read AI settings:', error);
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
      log.info('AI settings saved.');
    } catch (error) {
      log.error('Failed to save AI settings:', error);
      throw error;
    }
  },

  /**
   * Resets all settings to defaults and removes them from storage.
   */
  async reset(): Promise<void> {
    try {
      await browser.storage.local.remove(STORAGE_KEY);
      log.info('AI settings reset to defaults.');
    } catch (error) {
      log.error('Failed to reset AI settings:', error);
      throw error;
    }
  },
};
