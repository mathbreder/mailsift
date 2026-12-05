/**
 * Per-email analysis state, keyed by `headerMessageId` (the RFC 822
 * Message-ID header) rather than Thunderbird's numeric message id, which
 * is only stable within a session/folder and can change on reindexing.
 *
 * Storage key: `auto_analysis_state` -> Record<headerMessageId, EmailAnalysisRecord>
 *
 * Messages never seen by discovery have no entry here — that absence
 * itself means "not analyzed yet, zero attempts", so the map is never
 * pre-populated with the whole mailbox backlog.
 */

import { logger } from '../../shared/logger.js';

const log = logger.scoped('auto-analysis');

export type AnalysisState =
  | 'not_analyzed'
  | 'in_progress'
  | 'analyzed'
  | 'failed'
  | 'ignored';

export interface EmailAnalysisRecord {
  state: AnalysisState;
  accountId: string;
  folderPath: string;
  /** Analysis attempts made so far (content errors only — see retry policy in the scheduler). */
  attempts: number;
  /** ISO timestamp of the last state change. */
  updatedAt: string;
}

/** States after which discovery and the queue never touch the email again. */
export const TERMINAL_ANALYSIS_STATES: readonly AnalysisState[] = ['analyzed', 'failed', 'ignored'];

const STORAGE_KEY = 'auto_analysis_state';

async function readAll(): Promise<Record<string, EmailAnalysisRecord>> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  return data && typeof data === 'object'
    ? (data as Record<string, EmailAnalysisRecord>)
    : {};
}

async function writeAll(records: Record<string, EmailAnalysisRecord>): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: records });
}

export const autoAnalysisStateRepo = {
  async getAll(): Promise<Record<string, EmailAnalysisRecord>> {
    try {
      return await readAll();
    } catch (error) {
      log.error('Failed to read analysis state map:', error);
      return {};
    }
  },

  /** Returns the record for a message, or undefined if never seen. */
  async get(headerMessageId: string): Promise<EmailAnalysisRecord | undefined> {
    try {
      const all = await readAll();
      return all[headerMessageId];
    } catch (error) {
      log.error(`Failed to read analysis state for ${headerMessageId}:`, error);
      return undefined;
    }
  },

  /** True when the message has a terminal state — discovery must skip it. */
  async isTerminal(headerMessageId: string): Promise<boolean> {
    const record = await this.get(headerMessageId);
    return (
      record?.state === 'analyzed' ||
      record?.state === 'failed' ||
      record?.state === 'ignored'
    );
  },

  /** Sets the record's state, preserving the existing attempt count. */
  async setState(
    headerMessageId: string,
    fields: { state: AnalysisState; accountId: string; folderPath: string }
  ): Promise<void> {
    try {
      const all = await readAll();
      const existing = all[headerMessageId];
      all[headerMessageId] = {
        state: fields.state,
        accountId: fields.accountId,
        folderPath: fields.folderPath,
        attempts: existing?.attempts ?? 0,
        updatedAt: new Date().toISOString(),
      };
      await writeAll(all);
    } catch (error) {
      log.error(`Failed to set analysis state for ${headerMessageId}:`, error);
    }
  },

  /**
   * Increments the attempts counter after a content-error retry, setting
   * the state back to `not_analyzed` (still eligible for a future retry).
   * Returns the new attempt count so the caller can decide whether to
   * mark it `failed` instead.
   */
  async incrementAttempts(
    headerMessageId: string,
    accountId: string,
    folderPath: string
  ): Promise<number> {
    try {
      const all = await readAll();
      const existing = all[headerMessageId];
      const attempts = (existing?.attempts ?? 0) + 1;
      all[headerMessageId] = {
        state: 'not_analyzed',
        accountId,
        folderPath,
        attempts,
        updatedAt: new Date().toISOString(),
      };
      await writeAll(all);
      return attempts;
    } catch (error) {
      log.error(`Failed to increment analysis attempts for ${headerMessageId}:`, error);
      // Try to safely read the current attempt count without persisting changes
      try {
        const all = await readAll();
        return all[headerMessageId]?.attempts ?? 0;
      } catch {
        return 0;
      }
    }
  },
};
