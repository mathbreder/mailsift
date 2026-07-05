/**
 * Scheduled tick handler for automatic email analysis.
 *
 * Invoked periodically by the `auto-analysis-tick` alarm (see
 * `background.ts`). On each tick: checks the configured time window,
 * refills the queue via discovery when low, and processes at most one
 * email, applying the retry policy for failures.
 */

import type {
  ClassifySelectedEmailUseCase,
  ExecuteOutcome,
} from '../../application/classify-selected-email.use-case.js';
import { autoAnalysisSettingsRepo, type AutoAnalysisSettings } from '../settings/auto-analysis-settings.js';
import { autoAnalysisQueueRepo, type QueuedEmail } from './auto-analysis-queue.js';
import { autoAnalysisStateRepo } from './auto-analysis-state.js';
import { autoAnalysisSessionRepo } from './auto-analysis-session.js';
import { discoverPendingEmails } from './auto-analysis-discovery.js';
import { resolveMessageId } from './email-identity-resolver.js';
import { logger } from '../../shared/logger.js';

/** Refill discovery runs when the queue drops below this size. */
const QUEUE_REFILL_THRESHOLD = 20;

/** Content errors are retried up to this many times before becoming terminal. */
const MAX_CONTENT_ATTEMPTS = 3;

function isWithinWindow(
  settings: Pick<AutoAnalysisSettings, 'startTime' | 'endTime' | 'activeDays'>,
  now: Date
): boolean {
  if (!settings.activeDays.includes(now.getDay())) {
    return false;
  }
  const [startH, startM] = settings.startTime.split(':').map(Number);
  const [endH, endM] = settings.endTime.split(':').map(Number);
  const startMinutes = startH * 60 + startM;
  const endMinutes = endH * 60 + endM;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  if (startMinutes <= endMinutes) {
    return nowMinutes >= startMinutes && nowMinutes < endMinutes;
  }

  // Overnight window (e.g. 22:00–06:00): active from start through
  // midnight, then from midnight through end. The activeDays check
  // above still only considers *today's* weekday — the post-midnight
  // portion of the window is bound to today's date, not "yesterday
  // night's" configured day.
  return nowMinutes >= startMinutes || nowMinutes < endMinutes;
}

/**
 * Runs one scheduling tick. Safe to call repeatedly (e.g. every alarm
 * firing) — it's a no-op whenever the window is closed, the interval
 * hasn't elapsed, the run's batch limit was reached, or nothing is
 * pending.
 */
export async function runAutoAnalysisTick(
  useCase: ClassifySelectedEmailUseCase,
  keepalive: { begin: () => Promise<void>; end: () => Promise<void> }
): Promise<void> {
  const settings = await autoAnalysisSettingsRepo.get();

  if (!settings.enabled) {
    return;
  }

  const now = new Date();
  if (!isWithinWindow(settings, now)) {
    return;
  }

  const session = await autoAnalysisSessionRepo.getCurrent();
  if (session.processedCount >= settings.batchLimitPerRun) {
    return;
  }

  if (session.lastProcessedAt) {
    const elapsedSeconds = (now.getTime() - new Date(session.lastProcessedAt).getTime()) / 1000;
    if (elapsedSeconds < settings.intervalBetweenAnalysesSeconds) {
      return;
    }
  }

  const queueSize = await autoAnalysisQueueRepo.size();
  if (queueSize < QUEUE_REFILL_THRESHOLD) {
    await discoverPendingEmails(settings);
  }

  const item = await autoAnalysisQueueRepo.dequeue();
  if (!item) {
    return;
  }

  await processQueuedEmail(useCase, item, keepalive);
}

/** Processes a single queued email, applying the retry policy on failure. */
async function processQueuedEmail(
  useCase: ClassifySelectedEmailUseCase,
  item: QueuedEmail,
  keepalive: { begin: () => Promise<void>; end: () => Promise<void> }
): Promise<void> {
  if (await autoAnalysisStateRepo.isTerminal(item.headerMessageId)) {
    // Already analyzed/failed/ignored by a manual action or an earlier
    // auto run while it was still sitting in the queue — expected,
    // silent no-op. Never reprocess a terminal email.
    return;
  }

  const numericId = await resolveMessageId(item.headerMessageId);
  if (numericId === undefined) {
    // The message no longer exists where expected (moved/deleted between
    // discovery and processing). No state is written for it, so if it
    // reappears later (e.g. moved to another monitored folder under the
    // same Message-ID), a future discovery pass picks it up again instead
    // of it being stuck behind a stale `in_progress` record forever.
    logger.warn(
      `Auto-analysis: message ${item.headerMessageId} could not be resolved, dropping from queue.`
    );
    return;
  }

  await autoAnalysisStateRepo.setState(item.headerMessageId, {
    state: 'in_progress',
    accountId: item.accountId,
    folderPath: item.folderPath,
  });

  await keepalive.begin();
  let outcome: ExecuteOutcome;
  try {
    outcome = await useCase.execute(numericId, 'auto');
  } finally {
    await keepalive.end();
  }

  if (outcome.outcome === 'success') {
    await autoAnalysisSessionRepo.recordProcessed();
    return;
  }

  if (outcome.errorKind === 'connection') {
    // Systemic outage — don't burn the attempt budget, and stop this
    // tick entirely rather than trying (and failing) more emails in a
    // row. The item goes back to the front so it's the very next thing
    // tried once Ollama is reachable again.
    await autoAnalysisQueueRepo.requeueFront(item);
    logger.warn(`Auto-analysis: connection error, pausing until next tick. ${outcome.error.message}`);
    return;
  }

  const attempts = await autoAnalysisStateRepo.incrementAttempts(
    item.headerMessageId,
    item.accountId,
    item.folderPath
  );

  if (attempts >= MAX_CONTENT_ATTEMPTS) {
    await autoAnalysisStateRepo.setState(item.headerMessageId, {
      state: 'failed',
      accountId: item.accountId,
      folderPath: item.folderPath,
    });
  } else {
    await autoAnalysisQueueRepo.requeueBack(item);
  }

  await autoAnalysisSessionRepo.recordProcessed();
}
