/**
 * Tracks how many emails have been processed in the current daily
 * analysis window ("run"), so `batchLimitPerRun` can be enforced.
 *
 * Storage key: `auto_analysis_session` -> AutoAnalysisSession
 *
 * A new "run" starts whenever the tick detects a different local date
 * than the one stored — `processedCount` resets to 0 at that point.
 */

import { logger } from '../../shared/logger.js';

const log = logger.scoped('auto-analysis');

export interface AutoAnalysisSession {
  /** Local date (YYYY-MM-DD) of the current run. */
  date: string;
  /** Emails processed so far in this run. */
  processedCount: number;
  /** ISO timestamp of the last processed email, or null if none yet today. */
  lastProcessedAt: string | null;
}

const STORAGE_KEY = 'auto_analysis_session';

function todayLocalDate(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

async function readSession(): Promise<AutoAnalysisSession> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY] as AutoAnalysisSession | undefined;
  if (!data || data.date !== todayLocalDate()) {
    return { date: todayLocalDate(), processedCount: 0, lastProcessedAt: null };
  }
  return data;
}

async function writeSession(session: AutoAnalysisSession): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: session });
}

export const autoAnalysisSessionRepo = {
  /** Returns today's session, resetting the counter if the date rolled over. */
  async getCurrent(): Promise<AutoAnalysisSession> {
    try {
      return await readSession();
    } catch (error) {
      log.error('Failed to read auto-analysis session:', error);
      return { date: todayLocalDate(), processedCount: 0, lastProcessedAt: null };
    }
  },

  /** Records that one email was processed (counts toward `batchLimitPerRun`). */
  async recordProcessed(): Promise<void> {
    try {
      const session = await readSession();
      session.processedCount += 1;
      session.lastProcessedAt = new Date().toISOString();
      await writeSession(session);
    } catch (error) {
      log.error('Failed to update auto-analysis session:', error);
    }
  },
};
