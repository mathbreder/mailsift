/**
 * Settings storage layer for the local AI configuration.
 *
 * Persists user settings in Thunderbird's `storage.local` under the key
 * `ai_settings`. The only AI runtimes are local Ollama and local llama.cpp;
 * the add-on has two privacy modes, `offline` (default) and `local`.
 *
 * SECURITY: All data stays local to the user's machine. The settings hold no
 * credentials: any secret field or consent flag left by an older version is
 * dropped on read and on save.
 */

import { logger } from '../../shared/logger.js';
import { sanitizeStoredBaseUrl } from '../../shared/redaction.js';
import { isLocalAiRuntime, type LocalAiRuntime } from '../../domain/local-ai/index.js';
import {
  DEFAULT_PRIVACY_MODE,
  isPrivacyMode,
  type PrivacyMode,
} from '../../domain/privacy-mode.js';

const log = logger.scoped('settings');

/** Supported AI provider: both local runtimes are selected through `runtime`. */
export type AiProvider = 'ollama';

/** Persisted AI settings. */
export interface AiSettings {
  /** Always `ollama`; the concrete runtime is `runtime`. */
  provider: AiProvider;
  /** Loopback base URL of the Ollama API. */
  baseUrl: string;
  /** Model name to use. */
  model: string;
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
   * Local runtime used in `local` mode. Absent means `ollama`.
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
   * Security and privacy mode (MS-20): `offline` (deterministic only) or
   * `local`. Always interpret it through `resolveAiPolicy`.
   */
  privacyMode: PrivacyMode;
}

/** Storage key used for the settings object. */
const STORAGE_KEY = 'ai_settings';

const DEFAULT_OLLAMA_BASE_URL = 'http://127.0.0.1:11434';

/** Default settings applied on first run or after reset: offline mode. */
export const DEFAULT_SETTINGS: AiSettings = {
  provider: 'ollama',
  baseUrl: DEFAULT_OLLAMA_BASE_URL,
  model: '',
  timeout: 300,
  myEmails: [],
  securityAiEnabled: true,
  runtime: 'ollama',
  llamacppBaseUrl: 'http://127.0.0.1:8080',
  privacyMode: DEFAULT_PRIVACY_MODE,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/**
 * Normalizes whatever is stored (or about to be stored) into valid
 * `AiSettings`. Pure, idempotent and never throws.
 *
 * Migration record (MS-20): the external providers that earlier versions
 * offered (OpenRouter, DeepSeek) and any unknown or malformed provider value
 * become `offline`, with the remote endpoint and model name reset to the local
 * defaults. A valid existing Ollama configuration without a mode is migrated
 * to `local` to preserve its prior opt-in; new installations without stored
 * settings use `offline`. Invalid modes become `offline`. The API key, the external consent flag and the obsolete
 * `transportMode` are always removed. Unrelated fields (timeout, own
 * addresses, runtime, llama.cpp endpoint, security complement flag) are kept
 * when valid.
 */
export function normalizeAiSettings(raw: unknown): AiSettings {
  if (!isRecord(raw)) {
    return raw === undefined ? { ...DEFAULT_SETTINGS } : { ...DEFAULT_SETTINGS, privacyMode: 'offline' };
  }
  const providerRetired = raw.provider !== undefined && raw.provider !== 'ollama';
  let privacyMode: PrivacyMode = 'offline';
  if (!providerRetired) {
    if (isPrivacyMode(raw.privacyMode)) {
      privacyMode = raw.privacyMode;
    } else if (raw.privacyMode === undefined || raw.privacyMode === null) {
      privacyMode = raw.provider === 'ollama' ? 'local' : DEFAULT_PRIVACY_MODE;
    }
  }

  const keepEndpoint = !providerRetired && typeof raw.baseUrl === 'string' && raw.baseUrl.length > 0;

  return {
    provider: 'ollama',
    baseUrl: keepEndpoint ? sanitizeStoredBaseUrl(raw.baseUrl as string) : DEFAULT_OLLAMA_BASE_URL,
    model: !providerRetired && typeof raw.model === 'string' ? raw.model : DEFAULT_SETTINGS.model,
    timeout:
      typeof raw.timeout === 'number' && Number.isFinite(raw.timeout) && raw.timeout > 0
        ? raw.timeout
        : DEFAULT_SETTINGS.timeout,
    myEmails: Array.isArray(raw.myEmails)
      ? raw.myEmails.filter((entry): entry is string => typeof entry === 'string')
      : [],
    securityAiEnabled:
      typeof raw.securityAiEnabled === 'boolean'
        ? raw.securityAiEnabled
        : DEFAULT_SETTINGS.securityAiEnabled,
    runtime: isLocalAiRuntime(raw.runtime) ? raw.runtime : DEFAULT_SETTINGS.runtime,
    llamacppBaseUrl:
      typeof raw.llamacppBaseUrl === 'string' && raw.llamacppBaseUrl.length > 0
        ? sanitizeStoredBaseUrl(raw.llamacppBaseUrl)
        : DEFAULT_SETTINGS.llamacppBaseUrl,
    privacyMode,
  };
}

/**
 * Repository for AI settings.
 *
 * All methods are resilient to missing or corrupt storage.
 */
export const settingsRepo = {
  /**
   * Reads settings from storage.local, migrating and writing back once when
   * the stored shape is not the normalized one.
   * Returns offline defaults when no settings have been saved yet; a stored
   * value that is not a record falls back to offline.
   */
  async get(): Promise<AiSettings> {
    try {
      const result = await browser.storage.local.get(STORAGE_KEY);
      const data = result[STORAGE_KEY];
      if (data === undefined) {
        return { ...DEFAULT_SETTINGS };
      }
      if (!isRecord(data)) {
        return normalizeAiSettings(data);
      }
      const normalized = normalizeAiSettings(data);
      if (JSON.stringify(normalized) !== JSON.stringify(data)) {
        try {
          await browser.storage.local.set({ [STORAGE_KEY]: normalized });
          log.info('AI settings normalized for storage.');
        } catch (error) {
          log.error('Failed to write back normalized AI settings:', error);
        }
      }
      return normalized;
    } catch (error) {
      log.error('Failed to read AI settings:', error);
      return { ...DEFAULT_SETTINGS };
    }
  },

  /**
   * Persists settings to storage.local after normalizing them, so retired
   * providers, credentials and consent flags are never written.
   */
  async save(settings: AiSettings): Promise<void> {
    try {
      await browser.storage.local.set({ [STORAGE_KEY]: normalizeAiSettings(settings) });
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
