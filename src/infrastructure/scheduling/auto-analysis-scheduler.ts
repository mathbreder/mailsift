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
import type {
  AnalyzeEmailSecurityUseCase,
  SecurityOutcome,
} from '../../application/analyze-email-security.use-case.js';
import { settingsRepo } from '../settings/settings.js';
import { resolveAiPolicy } from '../../domain/privacy-mode.js';
import { autoAnalysisSettingsRepo } from '../settings/auto-analysis-settings.js';
import { autoAnalysisQueueRepo, type QueuedEmail } from './auto-analysis-queue.js';
import { autoAnalysisStateRepo, TERMINAL_ANALYSIS_STATES, type AnalysisStage } from './auto-analysis-state.js';
import { autoAnalysisSessionRepo } from './auto-analysis-session.js';
import { autoAnalysisControlRepo } from './auto-analysis-control.js';
import { isWithinWindow } from '../../domain/auto-analysis-schedule.js';
import { discoverPendingEmails } from './auto-analysis-discovery.js';
import { resolveMessageId } from './email-identity-resolver.js';
import { logger } from '../../shared/logger.js';

const log = logger.scoped('auto-analysis');

/** Refill discovery runs when the queue drops below this size. */
const QUEUE_REFILL_THRESHOLD = 20;

/** Content errors are retried up to this many times before becoming terminal. */
const MAX_STAGE_ATTEMPTS = 3;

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

  if (await autoAnalysisControlRepo.isPaused()) {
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

  const item = await autoAnalysisQueueRepo.claimNext();
  if (!item) {
    return;
  }

  try {
    await processQueuedEmail(useCase, securityUseCase, item, keepalive);
  } finally {
    await autoAnalysisQueueRepo.releaseClaim(item.headerMessageId, item.accountId);
  }
}

interface StageWhere {
  headerMessageId: string;
  accountId: string;
  folderPath: string;
}

function whereOf(item: QueuedEmail): StageWhere {
  return {
    headerMessageId: item.headerMessageId,
    accountId: item.accountId,
    folderPath: item.folderPath,
  };
}

/**
 * Records a content-error attempt for one stage: back to `not_analyzed`
 * while the budget lasts, `failed` once it is spent. Returns true when the
 * stage should be retried later. A stage that became terminal meanwhile
 * (a manual run finished it) is left alone.
 */
async function recordContentFailure(item: QueuedEmail, stage: AnalysisStage): Promise<boolean> {
  if (await autoAnalysisStateRepo.isStageTerminal(item.headerMessageId, stage, item.accountId)) {
    return false;
  }
  const attempts = await autoAnalysisStateRepo.incrementStageAttempts(
    item.headerMessageId,
    stage,
    item.accountId,
    item.folderPath
  );
  if (attempts >= MAX_STAGE_ATTEMPTS) {
    await autoAnalysisStateRepo.setStageState(item.headerMessageId, stage, {
      state: 'failed',
      accountId: item.accountId,
      folderPath: item.folderPath,
    });
    return false;
  }
  return true;
}

/**
 * Organizational stage. Returns whether to retry it via the front of the
 * queue (runtime connection failure, attempt burned) or the back (content
 * failure, attempt burned).
 */
async function runOrganizationalStage(
  useCase: ClassifySelectedEmailUseCase,
  numericId: number,
  item: QueuedEmail
): Promise<'done' | 'retry_front' | 'retry_back'> {
  const started = await autoAnalysisStateRepo.beginStage(item.headerMessageId, 'organizational', {
    accountId: item.accountId,
    folderPath: item.folderPath,
  });
  if (!started) return 'done';

  let outcome: ExecuteOutcome;
  try {
    outcome = await useCase.execute(numericId, 'auto');
  } catch (error) {
    log.error('Auto-analysis: organizational stage threw unexpectedly:', error);
    outcome = {
      outcome: 'error',
      errorKind: 'content',
      error: error instanceof Error ? error : new Error('Unexpected organizational failure.'),
    };
  }

  if (outcome.outcome === 'success') {
    await autoAnalysisStateRepo.setStageState(item.headerMessageId, 'organizational', {
      state: 'analyzed',
      accountId: item.accountId,
      folderPath: item.folderPath,
    });
    return 'done';
  }

  if (outcome.errorKind === 'connection') {
    const retry = await recordContentFailure(item, 'organizational');
    log.warn(`Auto-analysis: organizational runtime unavailable; ${retry ? 'retrying' : 'retry budget exhausted'}. ${outcome.error.message}`);
    return retry ? 'retry_front' : 'done';
  }

  return (await recordContentFailure(item, 'organizational')) ? 'retry_back' : 'done';
}

/**
 * Security stage. Independent of the organizational stage and of the AI
 * runtime: the deterministic verdict does not need either. Returns true
 * when the stage should be retried later.
 */
async function runSecurityStage(
  securityUseCase: AnalyzeEmailSecurityUseCase,
  numericId: number,
  item: QueuedEmail
): Promise<boolean> {
  const where = whereOf(item);
  const started = await autoAnalysisStateRepo.beginStage(where.headerMessageId, 'security', {
    accountId: where.accountId,
    folderPath: where.folderPath,
  });
  if (!started) return false;

  let outcome: SecurityOutcome;
  try {
    outcome = await securityUseCase.execute(numericId, 'auto', {
      shouldRun: async () =>
        !(await autoAnalysisStateRepo.isStageTerminal(
          item.headerMessageId,
          'security',
          item.accountId
        )),
    });
  } catch (error) {
    log.error('Auto-analysis: security stage threw unexpectedly:', error);
    outcome = {
      outcome: 'error',
      errorKind: 'content',
      error: error instanceof Error ? error : new Error('Unexpected security failure.'),
    };
  }

  if (outcome.outcome === 'skipped') {
    return false;
  }

  if (outcome.outcome === 'success') {
    await autoAnalysisStateRepo.setStageState(where.headerMessageId, 'security', {
      state: 'analyzed',
      accountId: where.accountId,
      folderPath: where.folderPath,
    });
    return false;
  }

  if (outcome.errorKind === 'blocked') {
    await autoAnalysisStateRepo.setStageState(where.headerMessageId, 'security', {
      state: 'failed',
      accountId: where.accountId,
      folderPath: where.folderPath,
    });
    return false;
  }

  if (outcome.errorKind === 'history_unavailable') {
    await autoAnalysisStateRepo.deferStageIfInProgress(where.headerMessageId, 'security', {
      accountId: where.accountId,
      folderPath: where.folderPath,
    });
    return true;
  }

  return recordContentFailure(item, 'security');
}

/**
 * Processes one queued email. The organizational and security stages are
 * tracked, run and retried independently: the security stage always runs
 * when it is pending (offline mode, runtime down, or the organizational
 * stage failed), and a retry only re-runs the stages that are still
 * pending. Nothing here inspects the provider or switches runtime.
 */
export async function processQueuedEmail(
  useCase: ClassifySelectedEmailUseCase,
  securityUseCase: AnalyzeEmailSecurityUseCase,
  item: QueuedEmail,
  keepalive: { begin: () => Promise<void>; end: () => Promise<void> }
): Promise<void> {
  if (item.subject !== undefined || item.sender !== undefined) {
    await autoAnalysisStateRepo.rememberTitle(item.headerMessageId, {
      accountId: item.accountId,
      folderPath: item.folderPath,
      subject: item.subject,
      sender: item.sender,
    });
  }

  const aiAllowed = resolveAiPolicy(await settingsRepo.get()).allowed;
  if (
    !aiAllowed &&
    !(await autoAnalysisStateRepo.isStageTerminal(
      item.headerMessageId,
      'organizational',
      item.accountId
    ))
  ) {
    // Configuration intentionally disabled AI for this queued message. Mark
    // that choice as terminal so enabling local AI later does not backfill it.
    await autoAnalysisStateRepo.setStageState(item.headerMessageId, 'organizational', {
      state: 'ignored',
      accountId: item.accountId,
      folderPath: item.folderPath,
    });
  }
  const organizationalPending =
    aiAllowed &&
    !(await autoAnalysisStateRepo.isStageTerminal(
      item.headerMessageId,
      'organizational',
      item.accountId
    ));
  const securityStatus = await autoAnalysisStateRepo.getStageStatus(
    item.headerMessageId,
    'security',
    item.accountId
  );
  const securityDeferred = securityStatus?.evidenceUnavailable === true;
  const securityPending =
    !securityDeferred &&
    !(
      securityStatus !== undefined &&
      TERMINAL_ANALYSIS_STATES.includes(securityStatus.stage.state)
    );
  if (!organizationalPending && !securityPending) {
    if (securityDeferred) {
      await autoAnalysisQueueRepo.requeueBack(item);
    }
    return;
  }

  const numericId = await resolveMessageId(item.headerMessageId, item.accountId, item.folderPath);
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

  let organizationalResult: 'done' | 'retry_front' | 'retry_back' = 'done';
  let securityRetry = securityDeferred;
  const needsKeepalive = aiAllowed && (organizationalPending || securityPending);

  if (needsKeepalive) {
    await keepalive.begin();
  }
  try {
    if (organizationalPending) {
      organizationalResult = await runOrganizationalStage(useCase, numericId, item);
    }
    if (securityPending) {
      securityRetry = await runSecurityStage(securityUseCase, numericId, item);
    }
  } finally {
    if (needsKeepalive) {
      await keepalive.end();
    }
  }

  if (organizationalResult === 'retry_front') {
    await autoAnalysisQueueRepo.requeueFront(item);
  } else if (organizationalResult === 'retry_back' || securityRetry) {
    await autoAnalysisQueueRepo.requeueBack(item);
  }

  if (organizationalResult !== 'retry_front') {
    await autoAnalysisSessionRepo.recordProcessed();
  }
}
