import { Result, ok, fail } from '../shared/result.js';
import { OllamaInvalidResponseError, PromptInjectionDetectedError } from '../shared/errors.js';
import { logger } from '../shared/logger.js';
import { describeModelValue } from '../shared/redaction.js';
import {
  constrainClassification,
  extractLinkDomains,
  lastExtension,
} from '../domain/security-signal-detector.js';
import { runPassiveAnalysis } from './passive-analysis-pipeline.js';
import { authVerificationSettingsRepo } from '../infrastructure/settings/auth-verification-settings.js';
import { domainOf, extractDisplayName } from '../domain/email-address.js';
import { senderProfileRepo } from '../infrastructure/memory/sender-profile-repository.js';
import {
  SecurityVerdict,
  SecurityClassification,
  DetectedSignal,
  ALLOWED_SECURITY_CLASSIFICATIONS,
} from '../domain/security-verdict.js';
import { ThunderbirdEmailReader } from '../infrastructure/thunderbird/thunderbird-email-reader.js';
import { ThunderbirdTagService } from '../infrastructure/thunderbird/thunderbird-tag-service.js';
import { ThunderbirdMessageActionService } from '../infrastructure/thunderbird/thunderbird-message-action-service.js';
import { ThunderbirdNotificationService } from '../infrastructure/thunderbird/thunderbird-notification-service.js';
import { settingsRepo } from '../infrastructure/settings/settings.js';
import { createOllamaClient, resolveModel } from '../infrastructure/ollama/ollama-client-factory.js';
import { buildSecurityVerdictPrompt } from '../infrastructure/prompts/security-verdict.prompt.js';
import { securityVerdictHistoryRepo } from '../infrastructure/ollama/security-verdict-history.js';
import { automaticActionsSettingsRepo } from '../infrastructure/settings/automatic-actions-settings.js';
import { decideAutomaticActions } from '../domain/automatic-actions.js';
import { EmailMessage, truncateSecurityBody } from '../domain/email-message.js';
import type { SenderObservation } from '../domain/sender-profile.js';

/** Auto-trigger notifications only fire at this risk score or above. */
const NOTIFICATION_RISK_THRESHOLD = 61;

/** Selects and enforces the bounded body used only by security analysis. */
export function getSecurityAnalysisBody(
  email: Pick<EmailMessage, 'textBody' | 'securityBodyText'>
): string {
  return truncateSecurityBody(email.securityBodyText ?? email.textBody);
}

/** Builds the sender-profile observation with the message's stable identity. */
export function buildSenderObservation(
  email: EmailMessage,
  domain: string,
  riskScore: number,
  signals: readonly DetectedSignal[],
  linkDomains: readonly string[],
  attachmentTypes: readonly string[]
): SenderObservation {
  return {
    domain,
    displayName: extractDisplayName(email.sender),
    riskScore,
    signals,
    linkDomains,
    attachmentTypes,
    messageId: email.headerMessageId,
  };
}

/**
 * Use case: run the dedicated security analysis on an email.
 *
 * Main flow:
 * 1. Read the selected email (own read — independent of whatever
 *    organizational classification may have already run on it)
 * 2. Detect prompt injection attempts (same protection as the
 *    organizational classifier — cheap regex, safe to duplicate)
 * 3. Run the deterministic signal detector, informed by the sender's
 *    local behavioral profile when one exists (no AI)
 * 4. Build the security prompt and call Ollama for summary/reasons
 * 5. Validate the JSON response
 * 6. Apply security-dimension tags
 * 6a. Update the sender's local behavioral profile with this observation
 * 7. Show notification with the verdict
 * 8. Save to the security verdict history
 *
 * Never throws — every failure path logs and shows a friendly error
 * (silenced for `trigger: 'auto'`), matching
 * `ClassifySelectedEmailUseCase`'s conventions. Unlike that use case,
 * this one returns nothing consumable for retry — see Task 10's plan
 * notes for why: it runs only as a best-effort step after a
 * successful organizational classification, never retried on its own.
 */
export class AnalyzeEmailSecurityUseCase {
  private readonly emailReader: ThunderbirdEmailReader;
  private readonly tagService: ThunderbirdTagService;
  private readonly messageActionService: ThunderbirdMessageActionService;
  private readonly notificationService: ThunderbirdNotificationService;

  constructor() {
    this.emailReader = new ThunderbirdEmailReader();
    this.tagService = new ThunderbirdTagService();
    this.messageActionService = new ThunderbirdMessageActionService();
    this.notificationService = new ThunderbirdNotificationService();
  }

  /**
   * Runs the full security analysis flow.
   *
   * @param messageId - Explicit message to analyze. When omitted, falls
   * back to whatever is currently selected in the active mail tab.
   * @param trigger - `'manual'` (always notifies) or `'auto'` (notifies
   * only when `riskScore >= 61`; errors are logged but never popped up).
   */
  async execute(
    messageId?: number,
    trigger: 'manual' | 'auto' = 'manual'
  ): Promise<void> {
    const silentErrors = trigger === 'auto';

    try {
      const settings = await settingsRepo.get();
      const automaticActionsSettings = await automaticActionsSettingsRepo.get();
      const ollamaClient = createOllamaClient(settings);
      const model = resolveModel(settings);

      const emailResult = await this.emailReader.getSelectedEmail(messageId);
      if (!emailResult.success) {
        await this.notificationService.showError(emailResult.error, { silent: silentErrors });
        return;
      }

      const email = emailResult.value;
      const securityBody = getSecurityAnalysisBody(email);

      const senderDomain = domainOf(email.sender);
      const replyToDomain = email.replyTo ? domainOf(email.replyTo) : undefined;

      const senderProfile = await senderProfileRepo.get(senderDomain);
      const addressTrustIndexes = await senderProfileRepo.getTrustIndexes();

      const authSettings = await authVerificationSettingsRepo.get();

      const passive = runPassiveAnalysis({
        signalInput: {
          senderDomain,
          replyToDomain,
          subject: email.subject,
          body: securityBody,
          links: email.links,
          attachmentNames: email.attachmentNames,
          authenticationResults: email.authenticationResults,
          trustedAuthServIds: authSettings.trustedAuthServIds,
          addressTrust: {
            senderAddress: email.sender,
            byAddress: addressTrustIndexes.byAddress,
            byDomain: addressTrustIndexes.byDomain,
          },
        },
        senderProfile,
      });

      if (passive.status === 'injection-detected') {
        const injectionCheck = passive.injection;
        logger.warn(
          `Prompt injection detected during security analysis of email #${email.id}.`
        );
        const injectionError = new PromptInjectionDetectedError(
          [...injectionCheck.patterns],
          injectionCheck.severity
        );
        await securityVerdictHistoryRepo.add({
          model,
          emailSubject: email.subject,
          emailFrom: email.sender,
          messageId: email.id,
          success: false,
          error: injectionError.message,
        });
        await this.notificationService.showError(injectionError, { silent: silentErrors });
        return;
      }

      const { signals, riskScore } = passive;

      const prompt = buildSecurityVerdictPrompt({
        subject: email.subject,
        senderDomain,
        body: securityBody,
        riskScore,
        signals,
      });

      const ollamaResult = await ollamaClient.chat({ model, prompt });

      if (!ollamaResult.success) {
        await securityVerdictHistoryRepo.add({
          model,
          emailSubject: email.subject,
          emailFrom: email.sender,
          messageId: email.id,
          success: false,
          error: ollamaResult.error.message,
        });
        await this.notificationService.showError(ollamaResult.error, { silent: silentErrors });
        return;
      }

      const rawResponse = ollamaResult.value;
      logger.info(`Security verdict response received (${rawResponse.length} chars).`);

      const parseResult = this.parseVerdict(rawResponse, riskScore, signals);

      if (!parseResult.success) {
        await securityVerdictHistoryRepo.add({
          model,
          emailSubject: email.subject,
          emailFrom: email.sender,
          messageId: email.id,
          success: false,
          error: parseResult.error.message,
        });
        await this.notificationService.showError(parseResult.error, { silent: silentErrors });
        return;
      }

      const verdict = parseResult.value;

      const tagResult = await this.tagService.applySecurityVerdictTags(email.id, verdict);

      if (!tagResult.success) {
        await securityVerdictHistoryRepo.add({
          model,
          emailSubject: email.subject,
          emailFrom: email.sender,
          messageId: email.id,
          success: false,
          error: tagResult.error.message,
          classification: verdict.classification,
          riskScore: verdict.riskScore,
          confidence: verdict.confidence,
          summary: verdict.summary,
          reasons: verdict.reasons,
        });
        await this.notificationService.showError(tagResult.error, { silent: silentErrors });
        return;
      }

      await senderProfileRepo.upsert(
        buildSenderObservation(
          email,
          senderDomain,
          verdict.riskScore,
          signals,
          extractLinkDomains(email.links),
          email.attachmentNames
            .map((name) => lastExtension(name))
            .filter((ext) => ext.length > 0)
        )
      );

      await securityVerdictHistoryRepo.add({
        model,
        emailSubject: email.subject,
        emailFrom: email.sender,
        messageId: email.id,
        success: true,
        classification: verdict.classification,
        riskScore: verdict.riskScore,
        confidence: verdict.confidence,
        summary: verdict.summary,
        reasons: verdict.reasons,
      });

      const automaticActionsDecision = decideAutomaticActions(verdict.classification, automaticActionsSettings, verdict.riskScore);
      if (automaticActionsDecision.move) {
        await this.messageActionService.moveToAccountJunkFolder(email.id);
      }

      if (automaticActionsDecision.markJunk) {
        await this.messageActionService.markAsJunk(email.id);
      }

      const silentSuccess = trigger === 'auto' && verdict.riskScore < NOTIFICATION_RISK_THRESHOLD;
      await this.notificationService.showSecurityVerdict(verdict, { silent: silentSuccess });

      logger.info('Security analysis completed successfully.');
    } catch (error) {
      const err =
        error instanceof Error
          ? error
          : new Error('Unexpected error while analyzing email security.');
      logger.error('Unexpected error in security use case:', error);
      await this.notificationService.showError(err, { silent: silentErrors });
    }
  }

  /**
   * Parses and validates the AI JSON response. `riskScore` and
   * `detectedSignals` come from the deterministic detector, not the AI
   * — they're threaded through here, not read from `raw`.
   */
  private parseVerdict(
    raw: string,
    riskScore: number,
    signals: readonly DetectedSignal[]
  ): Result<SecurityVerdict> {
    let parsed: Record<string, unknown>;

    try {
      parsed = JSON.parse(raw);
    } catch {
      return fail(
        new OllamaInvalidResponseError('the AI returned text that is not valid JSON.')
      );
    }

    if (typeof parsed !== 'object' || parsed === null) {
      return fail(new OllamaInvalidResponseError('the response is not a JSON object.'));
    }

    const classification = parsed['classification'];
    if (
      typeof classification !== 'string' ||
      !ALLOWED_SECURITY_CLASSIFICATIONS.includes(classification as SecurityClassification)
    ) {
      return fail(
        new OllamaInvalidResponseError(
          `invalid security classification: "${describeModelValue(classification)}".`
        )
      );
    }

    const confidence = parsed['confidence'];
    if (typeof confidence !== 'string' || !['low', 'medium', 'high'].includes(confidence)) {
      return fail(new OllamaInvalidResponseError(`invalid confidence: "${describeModelValue(confidence)}".`));
    }

    const summary = parsed['summary'];
    if (typeof summary !== 'string' || summary.trim().length === 0) {
      return fail(new OllamaInvalidResponseError('the "summary" field is empty or not text.'));
    }

    const reasons = parsed['reasons'];
    if (!Array.isArray(reasons) || reasons.some((r) => typeof r !== 'string')) {
      return fail(new OllamaInvalidResponseError('the "reasons" field is not a list of strings.'));
    }

    const constrained = constrainClassification(
      classification as SecurityClassification,
      riskScore
    );
    const finalReasons = constrained.adjusted
      ? [
          ...(reasons as string[]),
          `Classificação ajustada: os sinais determinísticos não sustentam o veredito (score ${riskScore}).`,
        ]
      : (reasons as string[]);

    return ok({
      classification: constrained.classification as SecurityClassification,
      riskScore,
      confidence: confidence as 'low' | 'medium' | 'high',
      summary,
      reasons: finalReasons,
      detectedSignals: signals,
    });
  }
}
