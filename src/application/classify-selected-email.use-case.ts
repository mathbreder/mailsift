import { Result, ok, fail } from '../shared/result.js';
import {
  OllamaConnectionError,
  OllamaCorsOrOfflineError,
  OllamaInvalidResponseError,
  PromptInjectionDetectedError,
} from '../shared/errors.js';
import { autoAnalysisStateRepo } from '../infrastructure/scheduling/auto-analysis-state.js';
import { logger } from '../shared/logger.js';
import { EmailMessage } from '../domain/email-message.js';
import { detectPromptInjection } from '../domain/prompt-injection-detector.js';
import {
  EmailClassification,
  Priority,
  Risk,
  SuggestedAction,
} from '../domain/email-classification.js';
import {
  ALLOWED_CATEGORIES,
  ALLOWED_PRIORITIES,
  ALLOWED_ACTIONS,
  ALLOWED_RISKS,
} from '../domain/allowed-categories.js';
import { ThunderbirdEmailReader } from '../infrastructure/thunderbird/thunderbird-email-reader.js';
import { ThunderbirdTagService } from '../infrastructure/thunderbird/thunderbird-tag-service.js';
import { ThunderbirdNotificationService } from '../infrastructure/thunderbird/thunderbird-notification-service.js';
import type { OllamaClient } from '../infrastructure/ollama/ollama-client.js';
import { settingsRepo } from '../infrastructure/settings/settings.js';
import { createOllamaClient, resolveModel } from '../infrastructure/ollama/ollama-client-factory.js';
import { buildClassificationPrompt } from '../infrastructure/prompts/classify-email.prompt.js';
import { isAddressedToAny } from '../domain/email-address.js';
import { historyRepo, type RawAiExchange } from '../infrastructure/ollama/ollama-history.js';

// ── Internal helpers ────────────────────────────────────────────

/** Parsed classification plus the raw AI exchange for history. */
interface ClassifyResult {
  classification: EmailClassification;
  raw: RawAiExchange;
}

/** Shape passed to saveHistory from execute(). */
interface SaveHistoryInput {
  email: EmailMessage;
  injectionCheck: ReturnType<typeof detectPromptInjection>;
  success: boolean;
  error?: string;
  classification?: EmailClassification;
  raw?: RawAiExchange;
}

/** Result of a full classification run, used by the auto-analysis scheduler to decide retry behavior. */
export type ExecuteOutcome =
  | { outcome: 'success'; messageId: number }
  | { outcome: 'error'; errorKind: 'connection' | 'content'; error: Error };

// ── Use case ────────────────────────────────────────────────────

/**
 * Use case: Classify the selected email with AI.
 *
 * Main flow:
 * 1. Read selected email via Thunderbird
 * 2. Detect prompt injection attempts in the content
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
    trigger: 'manual' | 'auto' = 'manual'
  ): Promise<ExecuteOutcome> {
    const silentErrors = trigger === 'auto';

    try {
      // Read settings from storage and create client fresh each execution
      const settings = await settingsRepo.get();
      const ollamaClient = createOllamaClient(settings);
      const model = resolveModel(settings);

      logger.info(`Starting classification with provider=${settings.provider}, model=${model}...`);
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
        email.attachmentNames
      );

      if (injectionCheck.detected) {
        // Medium/high severity — block completely
        logger.warn(
          `Prompt injection detected in email #${email.id}. Patterns: ${injectionCheck.patterns.join(', ')}`
        );
        const injectionError = new PromptInjectionDetectedError(
          [...injectionCheck.patterns],
          injectionCheck.severity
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
            raw: classificationResult.raw,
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

      const { classification, raw } = classificationResult.value;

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
            raw,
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
          raw,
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
      const silentSuccess = trigger === 'auto';
      await this.notificationService.showClassificationResult(
        classification,
        injectionCheck.patterns.length > 0 ? injectionCheck : undefined,
        { silent: silentSuccess }
      );

      logger.info('Classification completed successfully.');
      return { outcome: 'success', messageId: email.id };
    } catch (error) {
      // Unexpected error (bug)
      const err =
        error instanceof Error
          ? error
          : new Error('Unexpected error while classifying email.');
      logger.error('Unexpected error in use case:', error);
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
    if (error instanceof OllamaConnectionError || error instanceof OllamaCorsOrOfflineError) {
      return 'connection';
    }
    return 'content';
  }

  /** Max total attempts (initial + retries) when AI response validation fails. */
  private static readonly MAX_CLASSIFY_ATTEMPTS = 2;

  /**
   * Sends the email to Ollama and validates the response.
   *
   * Retries once when the AI response fails validation (not on connection
   * errors — those short-circuit immediately). Small models like 1.2B are
   * non-deterministic with default Ollama sampling (temperature > 0), so
   * the same prompt can produce valid JSON on a second attempt.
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
  ): Promise<
    | { success: true; value: ClassifyResult }
    | { success: false; error: Error; raw: RawAiExchange }
  > {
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

    for (let attempt = 1; attempt <= ClassifySelectedEmailUseCase.MAX_CLASSIFY_ATTEMPTS; attempt++) {
      // Call Ollama *before* any storage.local operation to avoid a race
      // condition where the storage transaction triggers an event-page
      // suspension check that closes the Experiment API IPC conduit.
      const raw: RawAiExchange = { prompt, response: '' };
      const ollamaResult = await ollamaClient.chat({ model, prompt });

      if (!ollamaResult.success) {
        // Connection error — no point retrying, short-circuit immediately
        raw.response = ollamaResult.error.message;
        return { success: false, error: ollamaResult.error, raw };
      }

      const rawResponse = ollamaResult.value;
      raw.response = rawResponse;

      logger.info(
        `Raw AI response (${rawResponse.length} chars): "${rawResponse.slice(0, 100)}..."`
      );

      const parseResult = this.parseClassification(rawResponse);

      if (parseResult.success) {
        return { success: true, value: { classification: parseResult.value, raw } };
      }

      // Validation failed. Retry once if we have attempts left.
      if (attempt < ClassifySelectedEmailUseCase.MAX_CLASSIFY_ATTEMPTS) {
        logger.info(
          `AI response validation failed (attempt ${attempt}/${ClassifySelectedEmailUseCase.MAX_CLASSIFY_ATTEMPTS}), retrying… ` +
          `Error: ${parseResult.error.message}`
        );
      } else {
        return { success: false, error: parseResult.error, raw };
      }
    }

    // Unreachable — the loop always returns via one of the branches above.
    throw new Error('classifyWithOllama: unexpected exit from retry loop');
  }

  /**
   * Parses and validates the AI JSON response.
   *
   * Validation criteria:
   * - Must be valid JSON
   * - All required fields must exist
   * - Categories must belong to the allowed list
   * - Priority, action and risk must use allowed values
   */
  private parseClassification(
    raw: string
  ): Result<EmailClassification> {
    let parsed: Record<string, unknown>;

    try {
      parsed = JSON.parse(raw);
    } catch {
      return fail(
        new OllamaInvalidResponseError(
          'the AI returned text that is not valid JSON.'
        )
      );
    }

    // Validate field types
    if (typeof parsed !== 'object' || parsed === null) {
      return fail(
        new OllamaInvalidResponseError('the response is not a JSON object.')
      );
    }

    // Validate categories (must be array)
    const categories = parsed['categories'];
    if (!Array.isArray(categories)) {
      return fail(
        new OllamaInvalidResponseError('the "categories" field is not a list.')
      );
    }

    // Validate each category
    const allowedSet = new Set(ALLOWED_CATEGORIES);
    const invalidCategories = categories.filter(
      (c: unknown) => typeof c !== 'string' || !allowedSet.has(c)
    );
    if (invalidCategories.length > 0) {
      return fail(
        new OllamaInvalidResponseError(
          `invalid categories: ${invalidCategories.join(', ')}.`
        )
      );
    }

    // Validate priority. Smaller models sometimes echo the "low_priority"
    // category name here instead of the plain priority scale (e.g.
    // "low_priority" instead of "low") — normalize that specific,
    // predictable confusion before rejecting the response.
    const rawPriority = parsed['priority'];
    const priority =
      typeof rawPriority === 'string' && rawPriority.endsWith('_priority')
        ? rawPriority.slice(0, -'_priority'.length)
        : rawPriority;
    if (
      typeof priority !== 'string' ||
      !ALLOWED_PRIORITIES.includes(priority)
    ) {
      return fail(
        new OllamaInvalidResponseError(
          `invalid priority: "${String(priority)}". Use: high, medium or low.`
        )
      );
    }

    // Validate summary
    const summary = parsed['summary'];
    if (typeof summary !== 'string' || summary.trim().length === 0) {
      return fail(
        new OllamaInvalidResponseError(
          'the "summary" field is empty or not text.'
        )
      );
    }

    // Validate suggested action
    const suggested_action = parsed['suggested_action'];
    if (
      typeof suggested_action !== 'string' ||
      !ALLOWED_ACTIONS.includes(suggested_action)
    ) {
      return fail(
        new OllamaInvalidResponseError(
          `invalid suggested action: "${String(suggested_action)}".`
        )
      );
    }

    // Validate risk
    const risk = parsed['risk'];
    if (
      typeof risk !== 'string' ||
      !ALLOWED_RISKS.includes(risk)
    ) {
      return fail(
        new OllamaInvalidResponseError(
          `invalid risk: "${String(risk)}".`
        )
      );
    }

    return ok({
      categories: categories as readonly string[],
      priority: priority as Priority,
      summary: summary,
      suggested_action: suggested_action as SuggestedAction,
      risk: risk as Risk,
    });
  }

  // ── History logging ─────────────────────────────────────────────

  /**
   * Saves a history entry to local storage.
   *
   * If `input.raw.historyId` is set (from a pending entry created by
   * `classifyWithOllama`), the existing entry is updated rather than
   * creating a duplicate — preserving the prompt that was saved before
   * the API call.
   */
  private async saveHistory(input: SaveHistoryInput, model: string): Promise<void> {
    const data = {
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
      raw: input.raw,
    };

    if (input.raw?.historyId) {
      await historyRepo.update(input.raw.historyId, data);
    } else {
      await historyRepo.add(data);
    }
  }
}
