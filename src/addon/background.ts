/**
 * Background script for Mailsift.
 *
 * Responsibilities:
 * - Register the toolbar button click event.
 * - Execute the classification use case.
 * - Ensure no sensitive data leaks to the console.
 *
 * SECURITY:
 * - No email body is logged to the console.
 * - No data is sent outside localhost.
 * - The email is treated as untrusted content.
 */

import { ClassifySelectedEmailUseCase } from '../application/classify-selected-email.use-case.js';
import { AnalyzeEmailSecurityUseCase } from '../application/analyze-email-security.use-case.js';
import { FullAnalysisUseCase } from '../application/full-analysis.use-case.js';
import { CheckThreatIntelUseCase } from '../application/check-threat-intel.use-case.js';
import {
  runAddressTrustAction,
  runAddressTrustUndo,
  type AddressTrustAction,
} from '../application/address-trust-actions.js';
import { runAutoAnalysisTick } from '../infrastructure/scheduling/auto-analysis-scheduler.js';
import { ThunderbirdEmailReader } from '../infrastructure/thunderbird/thunderbird-email-reader.js';
import { ThunderbirdNotificationService } from '../infrastructure/thunderbird/thunderbird-notification-service.js';
import { senderProfileRepo } from '../infrastructure/memory/sender-profile-repository.js';
import { verdictCorrectionRepo } from '../infrastructure/ollama/verdict-correction-repo.js';
import type { VerdictCorrection } from '../domain/verdict-correction.js';
import { domainOf } from '../domain/email-address.js';
import { logger, readLogBuffer } from '../shared/logger.js';
import { historyRepo } from '../infrastructure/ollama/ollama-history.js';
import type { HistoryEntry } from '../infrastructure/ollama/ollama-history.js';
import { securityVerdictHistoryRepo } from '../infrastructure/ollama/security-verdict-history.js';
import type { SecurityHistoryEntry } from '../infrastructure/ollama/security-verdict-history.js';
import { settingsRepo } from '../infrastructure/settings/settings.js';
import { securityRolloutSettingsRepo } from '../infrastructure/settings/security-rollout-settings.js';
import type { SecurityRollbackPersistence, SecurityRolloutState } from '../domain/security-rollout.js';
import type { AiSettings } from '../infrastructure/settings/settings.js';
import { autoAnalysisQueueRepo } from '../infrastructure/scheduling/auto-analysis-queue.js';
import type { QueuedEmail } from '../infrastructure/scheduling/auto-analysis-queue.js';
import { autoAnalysisStateRepo, headerMessageIdOfKey, TERMINAL_ANALYSIS_STATES, openStateOf, securityStageOf } from '../infrastructure/scheduling/auto-analysis-state.js';
import { resolveMessageId } from '../infrastructure/scheduling/email-identity-resolver.js';
import type { EmailAnalysisRecord } from '../infrastructure/scheduling/auto-analysis-state.js';
import { autoAnalysisSessionRepo } from '../infrastructure/scheduling/auto-analysis-session.js';
import { autoAnalysisControlRepo } from '../infrastructure/scheduling/auto-analysis-control.js';
import {
  prioritizeQueuedEmail,
  retryFailedStages,
  skipQueuedEmail,
  type QueueActionResult,
} from '../infrastructure/scheduling/auto-analysis-actions.js';
import { nextWindowOpening } from '../domain/auto-analysis-schedule.js';
import type { AutoAnalysisSession } from '../infrastructure/scheduling/auto-analysis-session.js';
import { autoAnalysisSettingsRepo } from '../infrastructure/settings/auto-analysis-settings.js';
import { automaticActionsSettingsRepo } from '../infrastructure/settings/automatic-actions-settings.js';
import type { AutomaticActionsSettings } from '../domain/automatic-actions.js';

const log = logger.scoped('background');

// ── Message protocol ────────────────────────────────────────────

/** Messages the popup can send to the background. */
type ExtensionMessage =
  | { type: 'history:getAll' }
  | { type: 'history:delete'; id: string }
  | { type: 'history:clear' }
  | { type: 'history:deleteGroup'; orgIds?: string[]; securityIds?: string[] }
  | { type: 'security:getAll' }
  | { type: 'security:clear' }
  | { type: 'security:markSender'; emailFrom: string; marked: 'trusted' | 'blocked' }
  | { type: 'security:reanalyze'; verdictId: string }
  | {
      type: 'security:correct';
      verdictId: string;
      classification: string;
      reasonCode?: string;
    }
  | { type: 'queue:getStatus' }
  | { type: 'queue:pause' }
  | { type: 'queue:resume' }
  | { type: 'queue:skip'; headerMessageId: string; accountId?: string }
  | { type: 'queue:retry'; headerMessageId: string; accountId?: string }
  | { type: 'queue:prioritize'; headerMessageId: string; accountId?: string }
  | { type: 'settings:get' }
  | { type: 'security-rollout:save'; state: SecurityRolloutState }
  | { type: 'security-rollout:restore'; state: SecurityRolloutState }
  | { type: 'settings:save'; settings: AiSettings }
  | { type: 'automatic-actions:save'; settings: AutomaticActionsSettings };

interface QueueStatusRecord extends QueuedEmail {
  state: EmailAnalysisRecord['state'];
  attempts: number;
  updatedAt: string;
  securityState: string;
  securityAttempts: number;
}

interface QueueStatusPayload {
  queue: QueuedEmail[];
  records: QueueStatusRecord[];
  session: AutoAnalysisSession;
  batchLimitPerRun: number;
  paused: boolean;
  enabled: boolean;
  /** ISO time of the next window opening, or null when none is scheduled. */
  nextRunAt: string | null;
}

/** Response sent back to the popup. */
type ExtensionResponse =
  | {
      ok: true;
      entries?: HistoryEntry[];
      securityEntries?: SecurityHistoryEntry[];
      settings?: AiSettings;
      rollout?: SecurityRolloutState | null;
      rollbackPersistence?: SecurityRollbackPersistence;
      queueStatus?: QueueStatusPayload;
      queueActionResult?: QueueActionResult;
      changed?: boolean;
      correctionId?: string;
      correction?: VerdictCorrection;
      corrections?: VerdictCorrection[];
    }
  | { ok: false; error: string; rollout?: SecurityRolloutState | null; rollbackPersistence?: SecurityRollbackPersistence };

// ── Init ────────────────────────────────────────────────────────

let useCase: ClassifySelectedEmailUseCase;
let securityUseCase: AnalyzeEmailSecurityUseCase;
let fullUseCase: FullAnalysisUseCase;
let threatIntelUseCase: CheckThreatIntelUseCase;
let emailReader: ThunderbirdEmailReader;
let notificationService: ThunderbirdNotificationService;
let initializationPromise: Promise<void>;

/**
 * Counts in-flight classifications so the keepalive alarm can prevent
 * event-page suspension during long Ollama requests (e.g., initial
 * model loading). Without this, the Experiment API IPC conduit is
 * destroyed mid-request and the bridge response cannot be delivered
 * back to the extension:
 *
 *   AbortError: Actor 'Conduits' destroyed before query 'RunListener'
 *
 * A counter (not a boolean) because manual (toolbar/context-menu) and
 * automatic (scheduled queue) classifications can interleave across
 * `await` points — a boolean would let one call's completion clear the
 * alarm while another classification is still genuinely in flight.
 * Incremented synchronously before `useCase.execute()` so it is visible
 * to all listeners as soon as it fires.
 */
let activeClassifications = 0;

/** Name of the keepalive alarm that prevents event-page suspension. */
const KEEPALIVE_ALARM = 'classify-keepalive';

/**
 * Interval (minutes) for the keepalive alarm. Must be short enough
 * that the event page stays alive between firings, but long enough
 * not to add meaningful overhead. 30 seconds = 0.5 min.
 */
const KEEPALIVE_INTERVAL = 0.5;

/** Name of the alarm that periodically checks the auto-analysis schedule. */
const AUTO_ANALYSIS_ALARM = 'auto-analysis-tick';

/** How often (minutes) the auto-analysis tick fires. */
const AUTO_ANALYSIS_TICK_MINUTES = 1;

/**
 * Creates the periodic auto-analysis alarm. The listener itself is
 * registered synchronously when this module loads so it can wake an
 * event page after suspension.
 *
 * **Keepalive alarm** — prevents Thunderbird from suspending the event
 * page while a classification is in-flight. It is created before every
 * classification starts and cleared when all finish (see the counter-
 * based guard in handleMessageDisplayClick, handleMenuClick, and the auto
 * keepalive callbacks below). As long as an un-fired alarm exists, the
 * event page is considered "active" and won't be suspended, keeping
 * the Conduits IPC channel alive for the Experiment API bridge
 * response. When the keepalive fires and classifications are still
 * in-flight, it is recreated immediately (intentionally not awaited)
 * because the mere act of scheduling the next fire is enough to keep
 * the page alive.
 *
 * **Auto-analysis alarm** — drives the scheduled queue. On each tick
 * it delegates to runAutoAnalysisTick, passing keepalive callbacks
 * that synchronize with the shared activeClassifications counter so
 * manual and automatic classifications do not cancel each other's
 * keepalive protection.
 *
 * The auto-analysis alarm is recreated on every background script
 * load, so it survives Thunderbird restarts.
 */
async function setupAlarmListeners(): Promise<void> {
  await browser.alarms.create(AUTO_ANALYSIS_ALARM, {
    periodInMinutes: AUTO_ANALYSIS_TICK_MINUTES,
  });
}

async function handleAlarm(alarm: BrowserNS.Alarm): Promise<void> {
  if (alarm.name === KEEPALIVE_ALARM && activeClassifications > 0) {
    await browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
  } else if (alarm.name === AUTO_ANALYSIS_ALARM) {
    await runAutoAnalysisTick(useCase, securityUseCase, {
      begin: async () => {
        activeClassifications++;
        await browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
      },
      end: async () => {
        activeClassifications--;
        if (activeClassifications === 0) {
          await browser.alarms.clear(KEEPALIVE_ALARM);
        }
      },
    });
  }
}

/**
 * Initializes the add-on when Thunderbird loads the background script.
 *
 * Uses `menus.removeAll()` first to clear stale menu items from a
 * previous session or add-on reload, avoiding "menu id already exists"
 * errors in the console during development.
 */
async function initialize(): Promise<void> {
  useCase = new ClassifySelectedEmailUseCase();
  securityUseCase = new AnalyzeEmailSecurityUseCase();
  fullUseCase = new FullAnalysisUseCase({ classify: useCase, security: securityUseCase });
  threatIntelUseCase = new CheckThreatIntelUseCase();
  emailReader = new ThunderbirdEmailReader();
  notificationService = new ThunderbirdNotificationService();

  try {
    await registerToolbarAndMenus();
    await setupAlarmListeners();
    await runStartupPrivacyMigration();
    log.info('Mailsift loaded. Button + context menu registered.');
    log.info(`loaded build ${__BUILD_TIMESTAMP__}`);
  } catch {
    log.error('Background initialization failed.');
    throw new Error('Mailsift initialization failed.');
  }
}

/**
 * Rewrites persisted data saved before the privacy redaction existed, so
 * raw prompts, AI responses, URL tokens and credentials do not stay on disk
 * until someone opens the matching screen. Each read migrates and writes
 * back once; a failure in one store does not block the others.
 */
async function runStartupPrivacyMigration(): Promise<void> {
  const steps: Array<[string, () => Promise<unknown>]> = [
    ['classification history', () => historyRepo.getAll()],
    ['security verdict history', () => securityVerdictHistoryRepo.getAll()],
    ['log buffer', () => readLogBuffer()],
    ['AI settings', () => settingsRepo.get()],
  ];
  for (const [name, step] of steps) {
    try {
      await step();
    } catch (error) {
      log.error(`Startup privacy migration failed for ${name}:`, error);
    }
  }
}

function hasFailedStage(record: EmailAnalysisRecord): boolean {
  return record.state === 'failed' || securityStageOf(record).state === 'failed';
}

function openRecords(
  stateRecords: Record<string, EmailAnalysisRecord>
): QueueStatusRecord[] {
  return Object.entries(stateRecords)
    .filter(([, record]) => !TERMINAL_ANALYSIS_STATES.includes(openStateOf(record)) || hasFailedStage(record))
    .map(([key, record]) => {
      const security = securityStageOf(record);
      return {
        headerMessageId: headerMessageIdOfKey(key, record),
        accountId: record.accountId,
        folderPath: record.folderPath,
        state: openStateOf(record),
        attempts: record.attempts,
        updatedAt: record.updatedAt,
        securityState: security.state,
        securityAttempts: security.attempts,
        subject: record.subject,
        sender: record.sender,
      };
    });
}

async function getQueueStatus(): Promise<QueueStatusPayload> {
  const [queue, stateRecords, session, settings, paused] = await Promise.all([
    autoAnalysisQueueRepo.getAll(),
    autoAnalysisStateRepo.getAll(),
    autoAnalysisSessionRepo.getCurrent(),
    autoAnalysisSettingsRepo.get(),
    autoAnalysisControlRepo.isPaused(),
  ]);
  const opening = settings.enabled && !paused ? nextWindowOpening(settings, new Date()) : null;

  return {
    queue,
    records: openRecords(stateRecords),
    session,
    batchLimitPerRun: settings.batchLimitPerRun,
    paused,
    enabled: settings.enabled,
    nextRunAt: opening ? opening.toISOString() : null,
  };
}

function isHeaderMessageId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 512;
}

// ── Message handler ─────────────────────────────────────────────

/**
 * Handles messages from the popup page.
 * Returns a promise that resolves to the response.
 */
async function handleMessage(
  message: unknown
): Promise<ExtensionResponse> {
  const msg = message as ExtensionMessage;

  try {
    switch (msg.type) {
      case 'history:getAll': {
        const entries = await historyRepo.getAll();
        return { ok: true, entries };
      }

      case 'history:delete': {
        await historyRepo.delete(msg.id);
        return { ok: true };
      }

      case 'history:clear': {
        await historyRepo.clear();
        return { ok: true };
      }

      case 'history:deleteGroup': {
        const securityIds = msg.securityIds ?? [];
        const deletedSecurity = await securityVerdictHistoryRepo.deleteManyResult(securityIds);
        if (!deletedSecurity.success) return { ok: false, error: 'security_history_delete_failed' };
        const corrections = await verdictCorrectionRepo.deleteForVerdicts(securityIds);
        let organizationalHistoryDeleteFailed = false;
        for (const id of msg.orgIds ?? []) {
          const deleted = await historyRepo.deleteResult(id);
          if (!deleted.success) organizationalHistoryDeleteFailed = true;
        }
        if (!corrections.success && organizationalHistoryDeleteFailed) {
          return { ok: false, error: 'history_group_partial_failure' };
        }
        if (organizationalHistoryDeleteFailed) {
          return { ok: false, error: 'organizational_history_delete_failed' };
        }
        if (!corrections.success) return { ok: false, error: 'security_corrections_delete_failed' };
        return { ok: true };
      }

      case 'security:getAll': {
        const history = await securityVerdictHistoryRepo.getAllResult();
        if (!history.success) return { ok: false, error: 'security_history_unavailable' };
        const corrections = await verdictCorrectionRepo.listResult();
        if (!corrections.success) return { ok: false, error: 'security_history_unavailable' };
        return { ok: true, securityEntries: history.value, corrections: corrections.value };
      }

      case 'security:clear': {
        const clearedHistory = await securityVerdictHistoryRepo.clear();
        if (!clearedHistory.success) return { ok: false, error: 'security_history_clear_failed' };
        const clearedCorrections = await verdictCorrectionRepo.clearAll();
        if (!clearedCorrections.success) return { ok: false, error: 'security_corrections_clear_failed' };
        return { ok: true };
      }

      case 'security:markSender': {
        const domain = domainOf(msg.emailFrom);
        if (!domain) {
          return { ok: false, error: 'Não foi possível extrair o domínio do remetente.' };
        }
        if (msg.marked === 'trusted') {
          await senderProfileRepo.markTrusted(domain);
        } else {
          await senderProfileRepo.markBlocked(domain);
        }
        await notificationService.showSenderMarked(domain, msg.marked);
        return { ok: true };
      }

      case 'security:correct': {
        const correction = await verdictCorrectionRepo.record({
          verdictId: msg.verdictId,
          classification: msg.classification,
          reasonCode: msg.reasonCode,
        });
        if (!correction.success) return { ok: false, error: correction.error };
        return {
          ok: true,
          changed: correction.value.changed,
          correctionId: correction.value.correction.id,
          correction: correction.value.correction,
        };
      }

      case 'security:reanalyze': {
        if (typeof msg.verdictId !== 'string' || msg.verdictId.trim().length === 0) {
          return { ok: false, error: 'Identificador de veredito inválido.' };
        }
        const historyResult = await securityVerdictHistoryRepo.getAllResult();
        if (!historyResult.success) {
          return { ok: false, error: 'Histórico de segurança indisponível.' };
        }
        const entry = historyResult.value.find((item) => item.id === msg.verdictId);
        const headerMessageId = entry?.headerMessageId?.trim();
        const accountId = entry?.accountId?.trim();
        if (!entry || !headerMessageId || !accountId) {
          return { ok: false, error: 'Este veredito não possui identidade verificada para reanálise.' };
        }
        const currentNumericId = await resolveMessageId(headerMessageId, accountId);
        if (currentNumericId === undefined) {
          return { ok: false, error: 'A mensagem não foi encontrada ou é ambígua para reanálise.' };
        }

        activeClassifications++;
        await browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
        try {
          const outcome = await securityUseCase.execute(currentNumericId, 'manual', {
            expectedIdentity: { headerMessageId, accountId },
          });
          if (outcome.outcome !== 'success') {
            return { ok: false, error: 'A reanálise não foi concluída. Consulte o histórico para ver o resultado.' };
          }
        } finally {
          activeClassifications--;
          if (activeClassifications === 0) {
            await browser.alarms.clear(KEEPALIVE_ALARM);
          }
        }
        return { ok: true };
      }

      case 'queue:getStatus': {
        const queueStatus = await getQueueStatus();
        return { ok: true, queueStatus };
      }

      case 'queue:pause':
      case 'queue:resume': {
        await autoAnalysisControlRepo.setPaused(msg.type === 'queue:pause');
        return { ok: true, queueStatus: await getQueueStatus() };
      }

      case 'queue:skip':
      case 'queue:retry':
      case 'queue:prioritize': {
        if (!isHeaderMessageId(msg.headerMessageId)) {
          return { ok: false, error: 'Identificador de e-mail inválido.' };
        }
        if (typeof msg.accountId !== 'string' || msg.accountId.trim().length === 0) {
          return { ok: false, error: 'Identificador de conta inválido.' };
        }
        const action =
          msg.type === 'queue:skip'
            ? skipQueuedEmail
            : msg.type === 'queue:retry'
              ? retryFailedStages
              : prioritizeQueuedEmail;
        const queueActionResult = await action(msg.headerMessageId, msg.accountId.trim());
        return { ok: true, queueActionResult, queueStatus: await getQueueStatus() };
      }

      case 'settings:get': {
        const settings = await settingsRepo.get();
        const rolloutSnapshot = await securityRolloutSettingsRepo.getSnapshot();
        return {
          ok: true,
          settings,
          rollout: rolloutSnapshot.state,
          rollbackPersistence: rolloutSnapshot.rollbackPersistence,
        };
      }

      case 'security-rollout:save': {
        try {
          await securityRolloutSettingsRepo.save(msg.state);
        } catch (error) {
          const rolloutSnapshot = await securityRolloutSettingsRepo.getSnapshot();
          const errorCode = error instanceof Error ? error.message : 'security_rollout_persistence_failed';
          return {
            ok: false,
            error: errorCode,
            rollout: rolloutSnapshot.state,
            rollbackPersistence: rolloutSnapshot.rollbackPersistence,
          };
        }
        const rolloutSnapshot = await securityRolloutSettingsRepo.getSnapshot();
        if (rolloutSnapshot.rollbackPersistence === 'unavailable' || rolloutSnapshot.rollbackPersistence === 'failed') {
          return {
            ok: false,
            error: 'security_rollout_persistence_failed',
            rollout: rolloutSnapshot.state,
            rollbackPersistence: rolloutSnapshot.rollbackPersistence,
          };
        }
        return {
          ok: true,
          rollout: rolloutSnapshot.state,
          rollbackPersistence: rolloutSnapshot.rollbackPersistence,
        };
      }

      case 'security-rollout:restore': {
        try {
          await securityRolloutSettingsRepo.restore(msg.state);
        } catch (error) {
          const rolloutSnapshot = await securityRolloutSettingsRepo.getSnapshot();
          const errorCode = error instanceof Error ? error.message : 'security_rollback_restore_failed';
          return {
            ok: false,
            error: errorCode,
            rollout: rolloutSnapshot.state,
            rollbackPersistence: rolloutSnapshot.rollbackPersistence,
          };
        }
        const rolloutSnapshot = await securityRolloutSettingsRepo.getSnapshot();
        if (rolloutSnapshot.rollbackPersistence !== 'inactive') {
          return {
            ok: false,
            error: 'security_rollback_restore_failed',
            rollout: rolloutSnapshot.state,
            rollbackPersistence: rolloutSnapshot.rollbackPersistence,
          };
        }
        return {
          ok: true,
          rollout: rolloutSnapshot.state,
          rollbackPersistence: rolloutSnapshot.rollbackPersistence,
        };
      }

      case 'settings:save': {
        await settingsRepo.save(msg.settings);
        return { ok: true };
      }

      case 'automatic-actions:save': {
        await automaticActionsSettingsRepo.save(msg.settings);
        return { ok: true };
      }

      default:
        return { ok: false, error: `Unknown message type: ${(msg as any).type}` };
    }
  } catch (error) {
    const msg2 = error instanceof Error ? error.message : 'Unknown error';
    log.error('Message handler error:', error);
    return { ok: false, error: msg2 };
  }
}

/**
 * Handler for the "Classify with AI" message display button click.
 * Classifies the message currently displayed in the tab that owns the
 * button. Does nothing when the displayed message cannot be resolved.
 */
async function handleMessageDisplayClick(tab?: BrowserNS.MailTab): Promise<void> {
  log.info('"Classify with AI" button clicked.');

  let displayedMessages: BrowserNS.MailMessageListPart | undefined;
  try {
    displayedMessages =
      tab?.id === undefined ? undefined : await browser.messageDisplay.getDisplayedMessages(tab.id);
  } catch (error) {
    log.warn('Could not resolve the displayed message, classification skipped:', error);
    return;
  }

  const messageId = displayedMessages?.messages[0]?.id;
  if (messageId === undefined) {
    log.warn('No displayed message could be resolved, classification skipped.');
    return;
  }

  activeClassifications++;
  await browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
  try {
    await fullUseCase.execute(messageId);
  } finally {
    activeClassifications--;
    if (activeClassifications === 0) {
      await browser.alarms.clear(KEEPALIVE_ALARM);
    }
  }
}

/**
 * Handler for context menu clicks.
 */
async function handleMenuClick(
  info: BrowserNS.OnClickData,
  _tab?: BrowserNS.Tab
): Promise<void> {
  switch (info.menuItemId) {
    case 'classify-email': {
      const messageId = getContextMenuMessageId(info);
      log.info(`Context menu: classify email triggered (messageId=${messageId ?? '(fallback to selection)'}).`);
      activeClassifications++;
      await browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
      try {
        await fullUseCase.execute(messageId);
      } finally {
        activeClassifications--;
        if (activeClassifications === 0) {
          await browser.alarms.clear(KEEPALIVE_ALARM);
        }
      }
      break;
    }

    case 'analyze-security': {
      const messageId = getContextMenuMessageId(info);
      log.info(`Context menu: analyze security triggered (messageId=${messageId ?? '(fallback to selection)'}).`);
      activeClassifications++;
      await browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
      try {
        await securityUseCase.execute(messageId);
      } finally {
        activeClassifications--;
        if (activeClassifications === 0) {
          await browser.alarms.clear(KEEPALIVE_ALARM);
        }
      }
      break;
    }

    case 'check-threat-intel': {
      const messageId = getContextMenuMessageId(info);
      log.info(`Context menu: check threat intel triggered (messageId=${messageId ?? '(fallback to selection)'}).`);
      await threatIntelUseCase.execute(messageId, { userInitiated: true });
      break;
    }

    case 'mark-sender-trusted': {
      log.info('Context menu: mark sender as trusted requested.');
      await handleSenderFeedback(info, 'trusted');
      break;
    }

    case 'mark-sender-blocked': {
      log.info('Context menu: mark sender as blocked requested.');
      await handleSenderFeedback(info, 'blocked');
      break;
    }

    case 'mark-address-trusted': {
      log.info('Context menu: mark address as trusted requested.');
      await handleAddressTrustFeedback(info, 'trust');
      break;
    }

    case 'mark-address-blocked': {
      log.info('Context menu: mark address as blocked requested.');
      await handleAddressTrustFeedback(info, 'block');
      break;
    }

    case 'undo-address-trust': {
      log.info('Context menu: undo address trust mark requested.');
      await handleAddressTrustUndo();
      break;
    }

    case 'view-history':
      log.info('Context menu: open history requested.');
      await openHistoryPage();
      break;
  }
}

/**
 * Handles the "mark trusted" / "mark blocked" context menu items.
 * Reads only the sender address (not the full email body), extracts
 * its domain, and records the feedback in the sender-profile memory.
 */
async function handleSenderFeedback(
  info: BrowserNS.OnClickData,
  marked: 'trusted' | 'blocked'
): Promise<void> {
  const messageId = getContextMenuMessageId(info);
  const senderResult = await emailReader.getSenderAddress(messageId);

  if (!senderResult.success) {
    await notificationService.showError(senderResult.error);
    return;
  }

  const domain = domainOf(senderResult.value);
  if (!domain) {
    log.warn('Could not extract a domain from the sender address; sender feedback skipped.');
    return;
  }

  if (marked === 'trusted') {
    await senderProfileRepo.markTrusted(domain);
  } else {
    await senderProfileRepo.markBlocked(domain);
  }

  await notificationService.showSenderMarked(domain, marked);
}

/**
 * Handles the "mark address trusted" / "block address" context menu items.
 * Reads only the sender header, then applies the mark to that single address
 * through the address-trust use case. Domain marks are not touched.
 */
async function handleAddressTrustFeedback(
  info: BrowserNS.OnClickData,
  action: Extract<AddressTrustAction, 'trust' | 'block'>
): Promise<void> {
  const messageId = getContextMenuMessageId(info);
  const senderResult = await emailReader.getSenderAddress(messageId);

  if (!senderResult.success) {
    await notificationService.showAddressTrustFailure(senderResult.error.message);
    return;
  }

  const result = await runAddressTrustAction(action, senderResult.value);
  if (!result.success) {
    await notificationService.showAddressTrustFailure(result.error.message);
    return;
  }

  if (result.value.kind === 'applied') {
    await notificationService.showAddressMarked(
      result.value.address,
      action === 'trust' ? 'trusted' : 'blocked'
    );
  }
}

/**
 * Handles the "Desfazer marca de endereço" context menu item by restoring the
 * mark state from the last address-trust action, if it is still within the
 * undo window.
 */
async function handleAddressTrustUndo(): Promise<void> {
  const result = await runAddressTrustUndo();

  if (!result.success) {
    await notificationService.showAddressTrustFailure(result.error.message);
    return;
  }

  if (result.value.kind === 'undone') {
    const { address, restored } = result.value;
    const restoredState = restored === null ? null : restored.userMarkedBlocked ? 'blocked' : 'trusted';
    await notificationService.showAddressUndone(address, restoredState);
  }
}

/**
 * Opens the history viewer in a new Thunderbird tab.
 */
async function openHistoryPage(): Promise<void> {
  log.info('Dashboard button clicked.');
  try {
    const url = browser.runtime.getURL('popup.html');
    await browser.tabs.create({ url, active: true });
    log.info('Dashboard tab created.');
  } catch {
    log.error('Dashboard tab could not be opened.');
  }
}

/**
 * Extracts the message ID from a context menu click, preferring the
 * message the context menu was actually opened on rather than the
 * mail tab's currently "selected" message, which can differ when a
 * message is already open elsewhere.
 */
function getContextMenuMessageId(
  info: BrowserNS.OnClickData
): number | undefined {
  return info.selectedMessages?.messages?.[0]?.id;
}

/**
 * Registers the toolbar button handler, context menu items, message
 * listener, and clears any stale menu items left from a prior session
 * or add-on reload — avoiding "menu id already exists" errors in the
 * console during development.
 */
async function registerToolbarAndMenus(): Promise<void> {
  await browser.menus.removeAll();

  await browser.menus.create({
    id: 'classify-email',
    title: 'Classificar com AI',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  await browser.menus.create({
    id: 'analyze-security',
    title: 'Analisar segurança',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  await browser.menus.create({
    id: 'check-threat-intel',
    title: 'Verificar domínios externamente',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  await browser.menus.create({
    id: 'mark-sender-trusted',
    title: 'Marcar remetente como confiável',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  await browser.menus.create({
    id: 'mark-sender-blocked',
    title: 'Bloquear remetente',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  await browser.menus.create({
    id: 'mark-address-trusted',
    title: 'Marcar endereço como confiável',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  await browser.menus.create({
    id: 'mark-address-blocked',
    title: 'Bloquear endereço',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  await browser.menus.create({
    id: 'undo-address-trust',
    title: 'Desfazer marca de endereço',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  await browser.menus.create({
    id: 'view-history',
    title: 'Ver histórico de classificações',
    contexts: ['message_display_action'],
  });
}

function runAfterInitialization(handler: () => Promise<void>): void {
  void initializationPromise.then(handler).catch(() => {
    log.error('Background event could not be handled.');
  });
}

function registerBackgroundEventListeners(): void {
  browser.action.onClicked.addListener(() => {
    runAfterInitialization(openHistoryPage);
  });

  browser.messageDisplayAction.onClicked.addListener((tab) => {
    runAfterInitialization(() => handleMessageDisplayClick(tab));
  });

  browser.menus.onClicked.addListener((info, tab) => {
    runAfterInitialization(() => handleMenuClick(info, tab));
  });

  browser.alarms.onAlarm.addListener((alarm) => {
    runAfterInitialization(() => handleAlarm(alarm));
  });

  browser.runtime.onMessage.addListener((message) =>
    initializationPromise
      .then(() => handleMessage(message))
      .catch(() => {
        log.error('Extension message could not be handled after initialization failure.');
        return { ok: false, error: 'Mailsift could not initialize.' };
      })
  );
}

registerBackgroundEventListeners();
initializationPromise = initialize();
void initializationPromise.catch(() => undefined);
