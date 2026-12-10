import { Result } from '../shared/result.js';
import {
  OllamaConnectionError,
  PromptInjectionDetectedError,
} from '../shared/errors.js';
import { autoAnalysisStateRepo } from '../infrastructure/scheduling/auto-analysis-state.js';
import { runExclusive } from '../infrastructure/scheduling/analysis-stage-lock.js';
import { logger } from '../shared/logger.js';
import { EmailMessage } from '../domain/email-message.js';
import { detectPromptInjection } from '../domain/prompt-injection-detector.js';
import { injectionGate } from '../domain/injection-gate.js';
import { EmailClassification } from '../domain/email-classification.js';
import { ORGANIZATIONAL_CONTRACT_V1 } from '../domain/ai-contracts/index.js';
import { ThunderbirdEmailReader } from '../infrastructure/thunderbird/thunderbird-email-reader.js';
import { ThunderbirdTagService } from '../infrastructure/thunderbird/thunderbird-tag-service.js';
import { ThunderbirdNotificationService } from '../infrastructure/thunderbird/thunderbird-notification-service.js';
import type { OllamaClient } from '../infrastructure/ollama/ollama-client.js';
import { settingsRepo } from '../infrastructure/settings/settings.js';
import { createOllamaClient, resolveModel } from '../infrastructure/ollama/ollama-client-factory.js';
import { buildClassificationPrompt } from '../infrastructure/prompts/classify-email.prompt.js';
import { isAddressedToAny } from '../domain/email-address.js';
import { historyRepo } from '../infrastructure/ollama/ollama-history.js';
import { requestContractResponse } from './ai-contract-request.js';

const log = logger.scoped('classify');

// ── Internal helpers ────────────────────────────────────────────

/** Shape passed to saveHistory from execute(). */
interface SaveHistoryInput {
  email: EmailMessage;
  injectionCheck: ReturnType<typeof detectPromptInjection>;
  success: boolean;
  error?: string;
  classification?: EmailClassification;
}

/** Result of a full classification run, used by the auto-analysis scheduler to decide retry behavior. */
export type ExecuteOutcome =
  | { outcome: 'success'; messageId: number }
  | { outcome: 'skipped' }
  | { outcome: 'error'; errorKind: 'connection' | 'content'; error: Error };

// ── Use case ────────────────────────────────────────────────────

/**
 * Use case: Classify the selected email with AI.
 *
 * Main flow:
 * 1. Read selected email via Thunderbird
 * 2. Detect prompt injection attempts in the content and apply `injectionGate`
 * 3. Build classification prompt
 * 4. Send to Ollama
 * 5. Validate JSON response
 * 6. Apply tags in Thunderbird
 * 7. Show notification with result
 *
 * On error at any step:
 * - Shows notification with friendly message
 * - Does not apply partial tags
 */
export class ClassifySelectedEmailUseCase {
  private readonly emailReader: ThunderbirdEmailReader;
  private readonly tagService: ThunderbirdTagService;
  private readonly notificationService: ThunderbirdNotificationService;

  constructor() {
    this.emailReader = new ThunderbirdEmailReader();
    this.tagService = new ThunderbirdTagService();
    this.notificationService = new ThunderbirdNotificationService();
  }

  /**
   * Runs the full classification flow.
   *
   * @param messageId - Explicit message to classify (e.g. from a
   * context-menu click on a specific row, or from the auto-analysis
   * scheduler). When omitted, falls back to whatever is currently
   * selected in the active mail tab (toolbar click).
   * @param trigger - `'manual'` (toolbar/context menu — always notifies)
   * or `'auto'` (scheduled queue — always silent on success; errors are
   * logged but never popped up, since they're expected to happen
   * unattended and are handled by the scheduler's retry policy).
   * Risk-driven alerting is no longer this use case's concern — see
   * `AnalyzeEmailSecurityUseCase`, which runs as a follow-up step and
   * owns the `riskScore`-based notification threshold instead.
   */
  async execute(
    messageId?: number,
    trigger: 'manual' | 'auto' = 'manual',
    options: { notifySuccess?: boolean; shouldRun?: () => Promise<boolean> } = {}
  ): Promise<ExecuteOutcome> {
    const resolvedIdResult = await this.emailReader.resolveTargetMessageId(messageId);
    if (!resolvedIdResult.success) {
      await this.notificationService.showError(resolvedIdResult.error, { silent: trigger === 'auto' });
      return {
        outcome: 'error',
        errorKind: this.classifyErrorKind(resolvedIdResult.error),
        error: resolvedIdResult.error,
      };
    }

    const targetMessageId = resolvedIdResult.value;
    return runExclusive(`organizational:${targetMessageId}`, async () => {
      if (options.shouldRun && !(await options.shouldRun())) {
        return { outcome: 'skipped' };
      }
      return this.run(targetMessageId, trigger, options);
    });
  }

  private async run(
    messageId: number | undefined,
    trigger: 'manual' | 'auto',
    options: { notifySuccess?: boolean }
  ): Promise<ExecuteOutcome> {
    const silentErrors = trigger === 'auto';

    try {
      // Read settings from storage and create client fresh each execution
      const settings = await settingsRepo.get();
      const ollamaClient = createOllamaClient(settings);
      const model = resolveModel(settings);

      log.info(`Starting classification with provider=${settings.provider}, model=${model}...`);
      const emailResult = await this.emailReader.getSelectedEmail(messageId);

      if (!emailResult.success) {
        await this.notificationService.showError(emailResult.error, { silent: silentErrors });
        return {
          outcome: 'error',
          errorKind: this.classifyErrorKind(emailResult.error),
          error: emailResult.error,
        };
      }

      const email = emailResult.value;

      // 2. Detect prompt injection BEFORE sending to AI
      const injectionCheck = detectPromptInjection(
        email.subject,
        email.textBody,
        email.attachmentNames,
        { sender: email.sender, recipients: email.recipients }
      );

      const gateDecision = injectionGate(injectionCheck?.confidence);

      if (gateDecision === 'block') {
        const patterns = Array.isArray(injectionCheck?.patterns) ? injectionCheck.patterns : [];
        log.warn(
          `Prompt injection gate blocked email #${email.id}. Patterns: ${patterns.join(', ')}`
        );
        const injectionError = new PromptInjectionDetectedError(
          [...patterns],
          injectionCheck?.severity ?? 'high'
        );

        await this.saveHistory(
          {
            email,
            injectionCheck,
            success: false,
            error: injectionError.message,
          },
          model
        );

        await this.notificationService.showError(injectionError, { silent: silentErrors });
        return { outcome: 'error', errorKind: 'content', error: injectionError };
      }

      // 3 & 4. Build prompt and call Ollama
      const classificationResult = await this.classifyWithOllama(
        email,
        settings.myEmails,
        ollamaClient,
        model
      );

      if (!classificationResult.success) {
        // Save failed history entry
        await this.saveHistory(
          {
            email,
            injectionCheck,
            success: false,
            error: classificationResult.error.message,
          },
          model
        );

        await this.notificationService.showError(classificationResult.error, { silent: silentErrors });
        return {
          outcome: 'error',
          errorKind: this.classifyErrorKind(classificationResult.error),
          error: classificationResult.error,
        };
      }

      const classification = classificationResult.value;

      // 5. Apply tags
      const tagResult = await this.tagService.applyClassificationTags(
        email.id,
        classification
      );

      if (!tagResult.success) {
        await this.saveHistory(
          {
            email,
            injectionCheck,
            success: false,
            error: tagResult.error.message,
            classification,
          },
          model
        );

        await this.notificationService.showError(tagResult.error, { silent: silentErrors });
        return { outcome: 'error', errorKind: 'content', error: tagResult.error };
      }

      // 6. Save success history entry
      await this.saveHistory(
        {
          email,
          injectionCheck,
          success: true,
          classification,
        },
        model
      );

      // Unify manual/automatic flows: mark the email as analyzed so the
      // scheduled queue never reprocesses something the user (or an
      // earlier automatic run) already classified.
      await autoAnalysisStateRepo.setState(email.headerMessageId, {
        state: 'analyzed',
        accountId: email.accountId,
        folderPath: email.folderPath,
      });

      // 7. Notify success. Always silent for 'auto' now — risk-driven
      // notifications are AnalyzeEmailSecurityUseCase's responsibility
      // (its own riskScore threshold), which runs as a follow-up step
      // after this use case succeeds (see the scheduler and background.ts).
      const silentSuccess = trigger === 'auto' || options.notifySuccess === false;
      await this.notificationService.showClassificationResult(
        classification,
        gateDecision === 'warn' && injectionCheck.patterns.length > 0 ? injectionCheck : undefined,
        { silent: silentSuccess }
      );

      log.info('Classification completed successfully.');
      return { outcome: 'success', messageId: email.id };
    } catch (error) {
      // Unexpected error (bug)
      const err =
        error instanceof Error
          ? error
          : new Error('Unexpected error while classifying email.');
      log.error('Unexpected error in use case:', error);
      await this.notificationService.showError(err, { silent: silentErrors });
      return { outcome: 'error', errorKind: this.classifyErrorKind(err), error: err };
    }
  }

  /**
   * Categorizes an error for the automatic queue's retry policy:
   * connection/availability failures (Ollama down) are retried without
   * burning the content-error attempt budget; everything else is a
   * content error (bad AI response, injection, empty email, tag failure).
   */
  private classifyErrorKind(error: Error): 'connection' | 'content' {
    if (error instanceof OllamaConnectionError) {
      return 'connection';
    }
    return 'content';
  }

  /**
   * Sends the email to Ollama and validates the response against the
   * organizational contract (`organizational-v1`).
   *
   * Retries once when the AI response fails its contract (parse or schema
   * failure). Transport failures short-circuit immediately, so connection
   * errors and cancellation never burn the retry budget. Small models like
   * 1.2B are non-deterministic with default Ollama sampling (temperature > 0),
   * so the same prompt can produce valid JSON on a second attempt.
   *
   * The prompt and the raw AI response are used only in memory here; they
   * are never written to history or logs.
   *
   * NOTE: The history entry is NOT saved before the bridge call because
   * `browser.storage.local.set()` (used internally by `historyRepo.add()`)
   * can trigger a Thunderbird event-page suspension check *before* the
   * asynchronous `bridge.chat()` starts. When the bridge call eventually
   * begins, the Conduits IPC channel may already have been destroyed,
   * causing:
   *
   *   AbortError: Actor 'Conduits' destroyed before query 'RunListener'
   *
   * The history entry is created after the classification completes,
   * in `saveHistory()`, which calls `historyRepo.add()` instead.
   */
  private async classifyWithOllama(
    email: EmailMessage,
    myEmails: readonly string[],
    ollamaClient: OllamaClient,
    model: string
  ): Promise<Result<EmailClassification>> {
    const prompt = buildClassificationPrompt({
      subject: email.subject,
      sender: email.sender,
      recipients: email.recipients,
      body: email.textBody,
      attachmentNames: email.attachmentNames,
      isAddressedToUser:
        myEmails.length > 0
          ? isAddressedToAny(email.recipients, myEmails)
          : undefined,
    });

    // Call Ollama *before* any storage.local operation to avoid a race
    // condition where the storage transaction triggers an event-page
    // suspension check that closes the Experiment API IPC conduit.
    return requestContractResponse(ORGANIZATIONAL_CONTRACT_V1, () =>
      ollamaClient.chat({ model, prompt })
    );
  }

  // ── History logging ─────────────────────────────────────────────

  /**
   * Saves a history entry to local storage. Holds classification metadata
   * only; the repository sanitizes the entry before it is persisted.
   */
  private async saveHistory(input: SaveHistoryInput, model: string): Promise<void> {
    await historyRepo.add({
      model,
      emailSubject: input.email.subject,
      emailFrom: input.email.sender,
      messageId: input.email.id,
      success: input.success,
      error: input.error,
      categories: input.classification?.categories,
      priority: input.classification?.priority,
      summary: input.classification?.summary,
      suggestedAction: input.classification?.suggested_action,
      risk: input.classification?.risk,
    });
  }
}
