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

  logger.info('Thunderbird Ollama Organizer loaded. Button + context menu registered.');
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

  try {
    // Try to find an existing history tab and focus it
    const tabs = await browser.tabs.query({ url });

    if (tabs.length > 0) {
      await browser.tabs.update(tabs[0].id!, { active: true });
    } else {
      await browser.tabs.create({ url, active: true });
    }
  } catch (error) {
    // Fallback: just create a new tab
    await browser.tabs.create({ url, active: true });
  }
}

// Initialize
initialize();
