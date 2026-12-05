/**
 * History service for classification results.
 *
 * Stores entries in Thunderbird's `storage.local` with a cap
 * to avoid unbounded storage growth.
 *
 * Entries hold classification metadata only. Prompts, raw AI responses
 * and URL query/fragment tokens are never persisted: every write goes
 * through `stripLegacyContent`, and every read migrates records saved
 * before that rule existed.
 *
 * SECURITY: All data stays local to the user's machine.
 * Nothing is transmitted outside the extension.
 */

import { logger } from '../../shared/logger.js';
import { migrateLegacyEntries, stripLegacyContent } from '../../shared/redaction.js';

const log = logger.scoped('history');

/**
 * Partial fields that can be updated on an existing history entry.
 * `id` and `timestamp` are never overwritten by an update.
 */
type HistoryUpdate = Omit<Partial<HistoryEntry>, 'id' | 'timestamp'>;

/** Maximum number of entries retained in storage. */
const MAX_ENTRIES = 200;

/** Storage key used for the history array. */
const STORAGE_KEY = 'ollama_classification_history';

/** A single classification history entry. */
export interface HistoryEntry {
  /** Unique id (timestamp-based). */
  id: string;
  /** ISO-8601 timestamp of when the classification ran. */
  timestamp: string;
  /**
   * Thunderbird message id at the time of classification (stable only
   * within the current session). Used to correlate with the security
   * verdict history for the popup's unified view — absent on entries
   * saved before this field existed.
   */
  messageId?: number;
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
}

/**
 * Generates a simple unique id based on timestamp + random suffix.
 */
function generateId(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Reads the full history array from storage.local.
 *
 * Migration: records saved before redaction may still hold prompts, raw AI
 * responses or URL tokens. They are sanitized here and written back once.
 * A failed write-back is logged but does not hide the readable entries.
 */
async function readAllEntries(): Promise<HistoryEntry[]> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  if (!Array.isArray(data)) return [];

  const migration = migrateLegacyEntries(data);
  if (migration.changed) {
    try {
      await writeAllEntries(migration.entries as HistoryEntry[]);
      log.info('Classification history migrated to the redacted format.');
    } catch (error) {
      log.error('Failed to write back migrated classification history:', error);
    }
  }
  return migration.entries as HistoryEntry[];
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
      log.error('Failed to read classification history:', error);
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
   * Returns the generated id so callers can update the entry later.
   */
  async add(entry: Omit<HistoryEntry, 'id' | 'timestamp'>): Promise<string> {
    try {
      const entries = await readAllEntries();

      const fullEntry: HistoryEntry = {
        ...stripLegacyContent(entry),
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
      log.info(`History entry saved (#${fullEntry.id})`);
      return fullEntry.id;
    } catch (error) {
      log.error('Failed to save classification history:', error);
      return '';
    }
  },

  /**
   * Updates non-identity fields on an existing history entry, matched by id.
   * Silently no-ops if the entry or storage read fails.
   */
  async update(id: string, fields: HistoryUpdate): Promise<void> {
    try {
      const entries = await readAllEntries();
      const idx = entries.findIndex((e) => e.id === id);
      if (idx === -1) {
        log.warn(`History entry #${id} not found for update.`);
        return;
      }
      entries[idx] = stripLegacyContent({ ...entries[idx], ...fields });
      await writeAllEntries(entries);
      log.info(`History entry updated (#${id})`);
    } catch (error) {
      log.error('Failed to update classification history:', error);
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
      log.error('Failed to delete history entry:', error);
    }
  },

  /**
   * Clears ALL history entries.
   */
  async clear(): Promise<void> {
    try {
      await browser.storage.local.remove(STORAGE_KEY);
      log.info('Classification history cleared.');
    } catch (error) {
      log.error('Failed to clear classification history:', error);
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
