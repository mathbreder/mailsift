import type { EmailClassification } from '../../domain/email-classification.js';
import type { InjectionSuspicion } from '../../domain/prompt-injection-detector.js';
import type { SecurityVerdict } from '../../domain/security-verdict.js';
import { DISPLAY_TEXTS, localizeStoredText, resolveDisplayLocale } from '../../domain/security-display-text.js';
import { logger } from '../../shared/logger.js';

const log = logger.scoped('thunderbird');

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
    log.info(`Classification result: ${messageParts.slice(0, 4).join(' | ')}`);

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
   * Shows a notification when an analysis starts, so the user sees that work
   * is running before the result arrives. `scope: 'full'` is the combined
   * classification + security run; `'security'` is security alone.
   */
  async showAnalysisStarted(options?: { silent?: boolean; scope?: 'full' | 'security' }): Promise<void> {
    if (options?.silent) {
      return;
    }

    const isFull = options?.scope === 'full';
    await browser.notifications.create(undefined, {
      type: 'basic',
      title: isFull ? '⏳ Análise iniciada' : '⏳ Análise de segurança iniciada',
      message: 'Analisando o e-mail selecionado. Você será avisado quando a análise terminar.',
      iconUrl: 'icons/icon-32.svg',
    });
  }

  /**
   * Shows a notification with the security analysis verdict.
   *
   * @param verdict - Security verdict result.
   */
  async showSecurityVerdict(
    verdict: SecurityVerdict,
    options?: { silent?: boolean; isAuthorized?: () => boolean }
  ): Promise<void> {
    const locale = resolveDisplayLocale(globalThis.navigator?.language);
    const texts = DISPLAY_TEXTS[locale];
    const emoji = this.riskScoreToEmoji(verdict.riskScore);
    const reasonsList = verdict.reasons.map((reason) => `  • ${localizeStoredText(reason, locale)}`).join('\n');
    const messageParts: string[] = [
      `${texts.rows.verdictClassification}: ${texts.classification[verdict.classification]}`,
      `${texts.rows.riskScore}: ${verdict.riskScore}/100 ${emoji}`,
      `${texts.analysisConfidenceLabel}: ${texts.analysisConfidence[verdict.confidence]}`,
      '',
      `🛡️ ${localizeStoredText(verdict.summary, locale)}`,
    ];
    if (verdict.aiRecommendation && verdict.rolloutMode && verdict.rolloutMode !== 'shadow') {
      const sourceLabel = locale === 'pt'
        ? verdict.rolloutMode === 'comparison' ? 'Comparação — candidato validado da IA' : 'Recomendação separada da IA'
        : verdict.rolloutMode === 'comparison' ? 'Comparison — validated AI candidate' : 'Separate AI recommendation';
      messageParts.splice(1, 0, `${sourceLabel}: ${texts.classification[verdict.aiRecommendation]}`);
    }
    if (verdict.modelConfidence !== undefined) {
      messageParts.splice(3, 0, `${texts.modelConfidenceLabel}: ${texts.analysisConfidence[verdict.modelConfidence]}`);
    }
    if (reasonsList) {
      messageParts.push('', `${texts.reasons}:`, reasonsList);
    }

    log.info(
      `Security verdict: classification=${verdict.classification} riskScore=${verdict.riskScore} confidence=${verdict.confidence}`
    );

    if (options?.silent) {
      return;
    }

    // Keep the check adjacent to the external notification call; an async
    // stage immediately before this method may have been invalidated by rollback.
    if (options?.isAuthorized && !options.isAuthorized()) return;

    await browser.notifications.create(undefined, {
      type: 'basic',
      title: verdict.riskScore >= 61
        ? locale === 'pt' ? '⚠️ Possível risco de segurança' : '⚠️ Possible security risk'
        : locale === 'pt' ? '✅ Análise de segurança concluída' : '✅ Security analysis complete',
      message: messageParts.join('\n'),
      iconUrl: 'icons/icon-32.svg',
    });
  }

  /**
   * Shows a confirmation after an on-demand threat-intel lookup
   * ("Verificar domínios externamente") completes, summarizing the
   * findings across all checked domains/URLs and providers.
   */
  async showThreatIntelResult(summary: string): Promise<void> {
    log.info(`Threat intel check completed: ${summary}`);
    await browser.notifications.create(undefined, {
      type: 'basic',
      title: '🔎 Verificação de inteligência externa concluída',
      message: summary,
      iconUrl: 'icons/icon-32.svg',
    });
  }

  /**
   * Shows a confirmation after the user marks a sender's domain as
   * trusted or blocked via the context menu.
   */
  async showSenderMarked(domain: string, marked: 'trusted' | 'blocked'): Promise<void> {
    const title =
      marked === 'trusted' ? '✅ Remetente marcado como confiável' : '🚫 Remetente bloqueado';
    log.info(`Sender domain "${domain}" marked as ${marked}.`);

    await browser.notifications.create(undefined, {
      type: 'basic',
      title,
      message: `Domínio: ${domain}`,
      iconUrl: 'icons/icon-32.svg',
    });
  }

  /**
   * Shows a confirmation after a sender address is marked trusted or blocked
   * via the context menu. Logs the outcome only, never the address.
   */
  async showAddressMarked(address: string, marked: 'trusted' | 'blocked'): Promise<void> {
    const title =
      marked === 'trusted' ? '✅ Endereço marcado como confiável' : '🚫 Endereço bloqueado';
    log.info(`Address trust mark applied: ${marked}.`);

    await browser.notifications.create(undefined, {
      type: 'basic',
      title,
      message: `Endereço: ${address}\nPara desfazer, use "Desfazer marca de endereço" em até 5 minutos.`,
      iconUrl: 'icons/icon-32.svg',
    });
  }

  /**
   * Shows a confirmation after an address trust mark is undone. `restored`
   * is the mark state that was put back, or null when the address has none.
   */
  async showAddressUndone(address: string, restored: 'trusted' | 'blocked' | null): Promise<void> {
    const state = restored === 'trusted' ? 'confiável' : restored === 'blocked' ? 'bloqueado' : 'sem marca';
    log.info(`Address trust undo applied: restored ${restored ?? 'none'}.`);

    await browser.notifications.create(undefined, {
      type: 'basic',
      title: '↩️ Marca de endereço desfeita',
      message: `Endereço: ${address}\nEstado restaurado: ${state}`,
      iconUrl: 'icons/icon-32.svg',
    });
  }

  /**
   * Shows a notification when an address trust action or undo cannot be applied.
   */
  async showAddressTrustFailure(message: string): Promise<void> {
    log.warn('Address trust action not applied.');
    await browser.notifications.create(undefined, {
      type: 'basic',
      title: '⚠️ Marca de endereço não aplicada',
      message,
      iconUrl: 'icons/icon-32.svg',
    });
  }

  /**
   * Shows a friendly error notification and logs to console.
   */
  async showError(error: Error, options?: { silent?: boolean }): Promise<void> {
    log.error(`Classification error: ${error.message}`);
    if (options?.silent) {
      return;
    }
    await browser.notifications.create(undefined, {
      type: 'basic',
      title: '❌ Erro na classificação',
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

  private riskScoreToEmoji(riskScore: number): string {
    if (riskScore >= 81) return '🔴';
    if (riskScore >= 61) return '🟠';
    if (riskScore >= 41) return '🟡';
    if (riskScore >= 21) return '🟢';
    return '✅';
  }
}
