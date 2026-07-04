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
import { logger } from '../shared/logger.js';
import { historyRepo } from '../infrastructure/ollama/ollama-history.js';
import type { HistoryEntry } from '../infrastructure/ollama/ollama-history.js';

// ── Message protocol ────────────────────────────────────────────

/** Messages the popup can send to the background. */
type HistoryMessage =
  | { type: 'history:getAll' }
  | { type: 'history:delete'; id: string }
  | { type: 'history:clear' };

/** Response sent back to the popup. */
type HistoryResponse =
  | { ok: true; entries?: HistoryEntry[] }
  | { ok: false; error: string };

// ── Init ────────────────────────────────────────────────────────

let useCase: ClassifySelectedEmailUseCase;

/**
 * Tracks whether a classification is in-flight so the
 * `runtime.onSuspend` handler can prevent premature event-page
 * suspension during long Ollama requests (e.g., initial model
 * loading), which would destroy the Experiment API IPC conduit
 * mid-request.
 *
 * Flag set synchronously before `useCase.execute()` so it is
 * visible to onSuspend as soon as it fires.
 */
let isClassifying = false;

/** Keepalive key written to storage.local during suspension attempts. */
const KEEPALIVE_KEY = '_thunderbird_ai_keepalive';

/**
 * Initializes the add-on when Thunderbird loads the background script.
 */
function initialize(): void {
  useCase = new ClassifySelectedEmailUseCase();

  // Register toolbar button handler
  browser.action.onClicked.addListener(handleToolbarClick);

  // Register context menu items
  browser.menus.create({
    id: 'classify-email',
    title: 'Classificar com Ollama',
    contexts: ['message_list'],
    icons: { '32': 'icons/icon-32.svg' },
  });

  browser.menus.create({
    id: 'view-history',
    title: 'Ver histórico de classificações',
    contexts: ['action'],
  });

  browser.menus.onClicked.addListener(handleMenuClick);

  // Listen for messages from the popup
  browser.runtime.onMessage.addListener(handleMessage);

  // Prevent event-page suspension during long-running classifications.
  // When the page is about to be suspended while a classification is
  // in-flight, start an async storage operation. Thunderbird detects
  // this "more activity" and fires onSuspendCanceled, keeping the page
  // alive until the classification completes.
  browser.runtime.onSuspend.addListener(() => {
    if (isClassifying) {
      // Fire-and-forget — deliberately NOT awaited so the sync handler
      // returns immediately while the async write begins, which is what
      // Thunderbird recognises as "more activity."
      // eslint-disable-next-line @typescript-eslint/no-floating-promises
      browser.storage.local.set({ [KEEPALIVE_KEY]: Date.now() });
    }
  });

  logger.info('Thunderbird Ollama Organizer loaded. Button + context menu registered.');
}

// ── Message handler ─────────────────────────────────────────────

/**
 * Handles messages from the popup page.
 * Returns a promise that resolves to the response.
 */
async function handleMessage(
  message: unknown
): Promise<HistoryResponse> {
  const msg = message as HistoryMessage;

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
  isClassifying = true;
  try {
    await useCase.execute();
  } finally {
    isClassifying = false;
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
    case 'classify-email':
      logger.info('Context menu: classify email triggered.');
      isClassifying = true;
      try {
        await useCase.execute();
      } finally {
        isClassifying = false;
      }
      break;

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

// Initialize
initialize();
