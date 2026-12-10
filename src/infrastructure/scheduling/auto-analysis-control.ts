/**
 * Pause state of the scheduled automatic analysis (#29).
 *
 * Pausing keeps the settings and the queue. Nothing is processed while paused,
 * and resuming continues from the same queue. Stored under its own key, so it
 * never changes the enable flag or the schedule.
 */

const STORAGE_KEY = 'auto_analysis_control';

interface ControlRecord {
  paused: boolean;
  changedAt: string;
}

async function readRecord(): Promise<ControlRecord> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const raw = result[STORAGE_KEY];
  if (raw !== null && typeof raw === 'object' && typeof (raw as ControlRecord).paused === 'boolean') {
    return raw as ControlRecord;
  }
  return { paused: false, changedAt: '' };
}

export const autoAnalysisControlRepo = {
  async isPaused(): Promise<boolean> {
    try {
      return (await readRecord()).paused;
    } catch {
      return false;
    }
  },

  async setPaused(paused: boolean, now: Date = new Date()): Promise<void> {
    await browser.storage.local.set({
      [STORAGE_KEY]: { paused, changedAt: now.toISOString() } satisfies ControlRecord,
    });
  },
};
