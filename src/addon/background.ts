/**
 * Background script for Thunderbird Ollama Organizer.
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
import { runAutoAnalysisTick } from '../infrastructure/scheduling/auto-analysis-scheduler.js';
import { logger } from '../shared/logger.js';
import { historyRepo } from '../infrastructure/ollama/ollama-history.js';
import type { HistoryEntry } from '../infrastructure/ollama/ollama-history.js';
import { settingsRepo } from '../infrastructure/settings/settings.js';
import type { AiSettings } from '../infrastructure/settings/settings.js';

// ── Message protocol ────────────────────────────────────────────

/** Messages the popup can send to the background. */
type ExtensionMessage =
  | { type: 'history:getAll' }
  | { type: 'history:delete'; id: string }
  | { type: 'history:clear' }
  | { type: 'settings:get' }
  | { type: 'settings:save'; settings: AiSettings };

/** Response sent back to the popup. */
type ExtensionResponse =
  | { ok: true; entries?: HistoryEntry[]; settings?: AiSettings }
  | { ok: false; error: string };

// ── Init ────────────────────────────────────────────────────────

let useCase: ClassifySelectedEmailUseCase;
let securityUseCase: AnalyzeEmailSecurityUseCase;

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
 * Creates the periodic auto-analysis alarm and registers the shared
 * alarm listener that handles both the keepalive and auto-analysis
 * tick alarms.
 *
 * **Keepalive alarm** — prevents Thunderbird from suspending the event
 * page while a classification is in-flight. It is created before every
 * classification starts and cleared when all finish (see the counter-
 * based guard in handleToolbarClick, handleMenuClick, and the auto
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

  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === KEEPALIVE_ALARM && activeClassifications > 0) {
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
    } else if (alarm.name === AUTO_ANALYSIS_ALARM) {
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      runAutoAnalysisTick(useCase, securityUseCase, {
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
      }).catch((error) => {
        logger.error('Auto-analysis tick failed:', error);
      });
    }
  });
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

  await registerToolbarAndMenus();

  await setupAlarmListeners();

  logger.info('Thunderbird Ollama Organizer loaded. Button + context menu registered.');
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

      case 'settings:get': {
        const settings = await settingsRepo.get();
        return { ok: true, settings };
      }

      case 'settings:save': {
        await settingsRepo.save(msg.settings);
        return { ok: true };
      }

      default:
        return { ok: false, error: `Unknown message type: ${(msg as any).type}` };
    }
  } catch (error) {
    const msg2 = error instanceof Error ? error.message : 'Unknown error';
    logger.error('Message handler error:', error);
    return { ok: false, error: msg2 };
  }
}

/**
 * Handler for the "Classify with Ollama" toolbar button click.
 */
async function handleToolbarClick(): Promise<void> {
  logger.info('"Classify with Ollama" button clicked.');
  activeClassifications++;
  await browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
  try {
    await useCase.execute();
    await securityUseCase.execute();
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
      logger.info(`Context menu: classify email triggered (messageId=${messageId ?? '(fallback to selection)'}).`);
      activeClassifications++;
      await browser.alarms.create(KEEPALIVE_ALARM, { delayInMinutes: KEEPALIVE_INTERVAL });
      try {
        await useCase.execute(messageId);
        await securityUseCase.execute(messageId);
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
      logger.info(`Context menu: analyze security triggered (messageId=${messageId ?? '(fallback to selection)'}).`);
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

    case 'view-history':
      logger.info('Context menu: open history requested.');
      await openHistoryPage();
      break;
  }
}

/**
 * Opens the history viewer in a new Thunderbird tab.
 */
async function openHistoryPage(): Promise<void> {
  const url = browser.runtime.getURL('popup.html');
  await browser.tabs.create({ url, active: true });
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

  browser.action.onClicked.addListener(handleToolbarClick);

  await browser.menus.create({
    id: 'classify-email',
    title: 'Classificar com Ollama',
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
    id: 'view-history',
    title: 'Ver histórico de classificações',
    contexts: ['action'],
  });

  browser.menus.onClicked.addListener(handleMenuClick);

  browser.runtime.onMessage.addListener(handleMessage);
}

// Initialize (async — deliberately not awaited so the background page
// finishes loading while initialization proceeds).
// eslint-disable-next-line @typescript-eslint/no-floating-promises
initialize();
