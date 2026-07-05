import type { EmailClassification } from '../../domain/email-classification.js';
import type { InjectionSuspicion } from '../../domain/prompt-injection-detector.js';
import { logger } from '../../shared/logger.js';

/**
 * Thunderbird notification service.
 *
 * Displays a classification summary after processing,
 * or a friendly error message in case of failure.
 */
export class ThunderbirdNotificationService {
  /**
   * Shows a notification with the classification result.
   *
   * @param classification - AI classification result.
   * @param injectionWarning - If provided, indicates suspicious patterns
   *                           were found (below blocking threshold).
   */
  async showClassificationResult(
    classification: EmailClassification,
    injectionWarning?: InjectionSuspicion,
    options?: { silent?: boolean }
  ): Promise<void> {
    const categoryList = classification.categories.join(', ') || 'none';
    const riskEmoji = this.riskToEmoji(classification.risk);

    const messageParts: string[] = [
      `Categories: ${categoryList}`,
      `Priority: ${classification.priority}`,
      `Risk: ${classification.risk} ${riskEmoji}`,
      `Action: ${classification.suggested_action}`,
      '',
      `📝 ${classification.summary}`,
    ];

    // Also log to console
    logger.info(`Classification result: ${messageParts.slice(0, 4).join(' | ')}`);

    // If there's a low-severity injection warning, add an alert
    if (injectionWarning && injectionWarning.patterns.length > 0) {
      messageParts.unshift(
        '',
        `⚠️ Caution: suspicious patterns found in the email:`,
        ...injectionWarning.patterns.map((p) => `  • ${p}`),
        ''
      );
    }

    if (options?.silent) {
      return;
    }

    await browser.notifications.create(undefined, {
      type: 'basic',
      title: injectionWarning
        ? '⚠️ Email classified (with caveats)'
        : '✅ Email classified with AI',
      message: messageParts.join('\n'),
      iconUrl: 'icons/icon-32.svg',
    });
  }

  /**
   * Shows a friendly error notification and logs to console.
   */
  async showError(error: Error, options?: { silent?: boolean }): Promise<void> {
    logger.error(`Classification error: ${error.message}`);
    if (options?.silent) {
      return;
    }
    await browser.notifications.create(undefined, {
      type: 'basic',
      title: '❌ Classification error',
      message: error.message,
      iconUrl: 'icons/icon-32.svg',
    });
  }

  private riskToEmoji(risk: string): string {
    switch (risk) {
      case 'possible_phishing':
        return '🚨';
      case 'suspicious':
        return '⚠️';
      default:
        return '✅';
    }
  }
}
