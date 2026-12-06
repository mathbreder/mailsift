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
import type { AnalyzeEmailSecurityUseCase } from '../../application/analyze-email-security.use-case.js';
import { settingsRepo } from '../settings/settings.js';
import { resolveAiPolicy } from '../../domain/privacy-mode.js';
import { autoAnalysisSettingsRepo, type AutoAnalysisSettings } from '../settings/auto-analysis-settings.js';
import { autoAnalysisQueueRepo, type QueuedEmail } from './auto-analysis-queue.js';
import { autoAnalysisStateRepo } from './auto-analysis-state.js';
import { autoAnalysisSessionRepo } from './auto-analysis-session.js';
import { discoverPendingEmails } from './auto-analysis-discovery.js';
import { resolveMessageId } from './email-identity-resolver.js';
import { logger } from '../../shared/logger.js';

const log = logger.scoped('auto-analysis');

/** Refill discovery runs when the queue drops below this size. */
const QUEUE_REFILL_THRESHOLD = 20;

/** Content errors are retried up to this many times before becoming terminal. */
const MAX_CONTENT_ATTEMPTS = 3;

/**
 * Checks whether a message has already reached a terminal state
 * (analyzed, failed, or ignored) by a manual action or an earlier
 * auto run while it was still sitting in the queue. When true, the
 * message is silently skipped — terminal emails are never reprocessed.
 */
async function isAlreadyTerminal(headerMessageId: string): Promise<boolean> {
  return autoAnalysisStateRepo.isTerminal(headerMessageId);
}

/**
 * Handles a connection-level failure from the AI provider. The item is
 * requeued at the front so it is retried immediately on the next tick,
 * rather than burning the attempt budget on a systemic outage. This
 * tick stops here rather than trying more emails that would also fail.
 */
async function handleConnectionError(
  item: QueuedEmail,
  errorMessage: string
): Promise<void> {
  await autoAnalysisQueueRepo.requeueFront(item);
  log.warn(`Auto-analysis: connection error, pausing until next tick. ${errorMessage}`);
}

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

  return isWithinOvernightWindow(startMinutes, endMinutes, nowMinutes);
}

/**
 * Checks whether `nowMinutes` falls within an overnight window that
 * crosses midnight (e.g. 22:00–06:00). The `activeDays` check in
 * the caller already verified today's weekday — the post-midnight
 * portion of the window is bound to today's date, not the previous
 * night's configured day.
 */
function isWithinOvernightWindow(
  startMinutes: number,
  endMinutes: number,
  nowMinutes: number
): boolean {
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
  securityUseCase: AnalyzeEmailSecurityUseCase,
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

  await processQueuedEmail(useCase, securityUseCase, item, keepalive);
}

/**
 * Offline mode: no AI classification is attempted. Only the deterministic
 * security analysis runs and the email is marked analyzed.
 */
async function processDeterministicOnly(
  securityUseCase: AnalyzeEmailSecurityUseCase,
  numericId: number,
  item: QueuedEmail
): Promise<void> {
  try {
    await securityUseCase.execute(numericId, 'auto');
  } catch (error) {
    log.error('Auto-analysis: deterministic security analysis failed (not retried):', error);
  }
  await autoAnalysisStateRepo.setState(item.headerMessageId, {
    state: 'analyzed',
    accountId: item.accountId,
    folderPath: item.folderPath,
  });
  await autoAnalysisSessionRepo.recordProcessed();
}

/** Processes a single queued email, applying the retry policy on failure. */
async function processQueuedEmail(
  useCase: ClassifySelectedEmailUseCase,
  securityUseCase: AnalyzeEmailSecurityUseCase,
  item: QueuedEmail,
  keepalive: { begin: () => Promise<void>; end: () => Promise<void> }
): Promise<void> {
  if (await isAlreadyTerminal(item.headerMessageId)) {
    return;
  }

  const numericId = await resolveMessageId(item.headerMessageId);
  if (numericId === undefined) {
    // The message no longer exists where expected (moved/deleted between
    // discovery and processing). No state is written for it, so if it
    // reappears later (e.g. moved to another monitored folder under the
    // same Message-ID), a future discovery pass picks it up again instead
    // of it being stuck behind a stale `in_progress` record forever.
    log.warn(
      `Auto-analysis: message ${item.headerMessageId} could not be resolved, dropping from queue.`
    );
    return;
  }

  await autoAnalysisStateRepo.setState(item.headerMessageId, {
    state: 'in_progress',
    accountId: item.accountId,
    folderPath: item.folderPath,
  });

  if (!resolveAiPolicy(await settingsRepo.get()).allowed) {
    await processDeterministicOnly(securityUseCase, numericId, item);
    return;
  }

  await keepalive.begin();
  let outcome: ExecuteOutcome;
  try {
    outcome = await useCase.execute(numericId, 'auto');

    // Best-effort security analysis, only after a successful
    // organizational classification, and still inside the keepalive
    // bracket (it makes its own Ollama call). A failure here is logged
    // and swallowed — it never affects the queue/retry policy below,
    // since the email is already `analyzed` by the classification that
    // just succeeded.
    if (outcome.outcome === 'success') {
      try {
        await securityUseCase.execute(numericId, 'auto');
      } catch (error) {
        log.error('Auto-analysis: security analysis step failed (best-effort, not retried):', error);
      }
    }
  } finally {
    await keepalive.end();
  }

  if (outcome.outcome === 'success') {
    await autoAnalysisSessionRepo.recordProcessed();
    return;
  }

  if (outcome.errorKind === 'connection') {
    await handleConnectionError(item, outcome.error.message);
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
