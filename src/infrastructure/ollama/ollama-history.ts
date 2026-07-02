/**
 * History service for classification prompts and responses.
 *
 * Stores entries in Thunderbird's `storage.local` with a cap
 * to avoid unbounded storage growth.
 *
 * Each entry stores the full prompt and response so the user
 * can review what was sent to and received from the AI.
 *
 * SECURITY: All data stays local to the user's machine.
 * Nothing is transmitted outside the extension.
 */

import { logger } from '../../shared/logger.js';

/** Maximum number of entries retained in storage. */
const MAX_ENTRIES = 200;

/** Storage key used for the history array. */
const STORAGE_KEY = 'ollama_classification_history';

/** The raw Ollama response text before validation. */
export interface RawAiExchange {
  prompt: string;
  response: string;
}

/** A single classification history entry. */
export interface HistoryEntry {
  /** Unique id (timestamp-based). */
  id: string;
  /** ISO-8601 timestamp of when the classification ran. */
  timestamp: string;
  /** Ollama model used. */
  model: string;
  /** Email subject line. */
  emailSubject: string;
  /** Email sender. */
  emailFrom: string;
  /** Whether the classification succeeded. */
  success: boolean;
  /** Human-readable error message when success is false. */
  error?: string;

  // Only present when success is true:
  /** Parsed categories. */
  categories?: readonly string[];
  /** Parsed priority. */
  priority?: string;
  /** Parsed summary. */
  summary?: string;
  /** Parsed suggested action. */
  suggestedAction?: string;
  /** Parsed risk level. */
  risk?: string;

  // Raw AI exchange (stored so the user can inspect):
  raw?: RawAiExchange;
}

/**
 * Generates a simple unique id based on timestamp + random suffix.
 */
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Reads the full history array from storage.local.
 */
async function readAllEntries(): Promise<HistoryEntry[]> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  return Array.isArray(data) ? data : [];
}

/**
 * Writes a full history array to storage.local.
 */
async function writeAllEntries(entries: HistoryEntry[]): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: entries });
}

/**
 * Repository for classification history.
 *
 * All methods are resilient to missing or corrupt storage.
 */
export const historyRepo = {
  /**
   * Returns all history entries, newest first.
   */
  async getAll(): Promise<HistoryEntry[]> {
    try {
      const entries = await readAllEntries();
      return entries.sort(
        (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
      );
    } catch (error) {
      logger.error('Failed to read classification history:', error);
      return [];
    }
  },

  /**
   * Returns the most recent N entries.
   */
  async getRecent(count: number): Promise<HistoryEntry[]> {
    const all = await this.getAll();
    return all.slice(0, Math.max(1, count));
  },

  /**
   * Appends a new entry to the history (newest-first in storage).
   *
   * Automatically evicts the oldest entries when MAX_ENTRIES is exceeded.
   */
  async add(entry: Omit<HistoryEntry, 'id' | 'timestamp'>): Promise<void> {
    try {
      const entries = await readAllEntries();

      const fullEntry: HistoryEntry = {
        ...entry,
        id: generateId(),
        timestamp: new Date().toISOString(),
      };

      entries.push(fullEntry);

      // Evict oldest entries beyond the cap.
      while (entries.length > MAX_ENTRIES) {
        // Find the oldest entry (oldest timestamp).
        const oldestIdx = entries.reduce(
          (minIdx, e, i, arr) =>
            new Date(e.timestamp).getTime() < new Date(arr[minIdx].timestamp).getTime()
              ? i
              : minIdx,
          0
        );
        entries.splice(oldestIdx, 1);
      }

      await writeAllEntries(entries);
      logger.info(`History entry saved (#${fullEntry.id})`);
    } catch (error) {
      logger.error('Failed to save classification history:', error);
    }
  },

  /**
   * Deletes a specific entry by id.
   */
  async delete(id: string): Promise<void> {
    try {
      const entries = await readAllEntries();
      const filtered = entries.filter((e) => e.id !== id);
      if (filtered.length !== entries.length) {
        await writeAllEntries(filtered);
      }
    } catch (error) {
      logger.error('Failed to delete history entry:', error);
    }
  },

  /**
   * Clears ALL history entries.
   */
  async clear(): Promise<void> {
    try {
      await browser.storage.local.remove(STORAGE_KEY);
      logger.info('Classification history cleared.');
    } catch (error) {
      logger.error('Failed to clear classification history:', error);
    }
  },

  /**
   * Returns the total number of entries stored.
   */
  async count(): Promise<number> {
    try {
      const entries = await readAllEntries();
      return entries.length;
    } catch {
      return 0;
    }
  },
};
