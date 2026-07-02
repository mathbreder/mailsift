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
 * Initializes the add-on when Thunderbird loads the background script.
 */
function initialize(): void {
  useCase = new ClassifySelectedEmailUseCase();

  // Register toolbar button handler
  browser.browserAction.onClicked.addListener(handleToolbarClick);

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
    contexts: ['browser_action'],
  });

  browser.menus.onClicked.addListener(handleMenuClick);

  // Listen for messages from the popup
  browser.runtime.onMessage.addListener(handleMessage);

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
  await useCase.execute();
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
      await useCase.execute();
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
