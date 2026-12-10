import { AiParseError, AiSchemaError, AiTransportError, PromptInjectionDetectedError } from '../shared/errors.js';
import { fail } from '../shared/result.js';
import { logger } from '../shared/logger.js';
import {
  constrainClassification,
  extractLinkDomains,
  lastExtension,
  type ClassificationAdjustmentReason,
} from '../domain/security-signal-detector.js';
import {
  aiStatusNote,
  deterministicClassificationOf,
  deterministicReasons,
  deterministicSummary,
  INJECTION_WARNING_NOTE,
  mergeAiProposal,
  type DeterministicEvidence,
} from '../domain/deterministic-verdict.js';
import { runPassiveAnalysis, type InjectionDetector } from './passive-analysis-pipeline.js';
import { authVerificationSettingsRepo } from '../infrastructure/settings/auth-verification-settings.js';
import { domainOf, extractDisplayName } from '../domain/email-address.js';
import { senderProfileRepo } from '../infrastructure/memory/sender-profile-repository.js';
import {
  SecurityVerdict,
  SecurityClassification,
  DetectedSignal,
  AiComplementStatus,
  AiUnavailableReason,
} from '../domain/security-verdict.js';
import { SECURITY_CONTRACT_V2, type SecurityVerdictContentV2 } from '../domain/ai-contracts/index.js';
import {
  availableEvidenceIds,
  groundObservations,
  type GroundedObservation,
} from '../domain/grounded-explanations.js';
import { requestContractResponse } from './ai-contract-request.js';
import { ThunderbirdEmailReader } from '../infrastructure/thunderbird/thunderbird-email-reader.js';
import { ThunderbirdTagService } from '../infrastructure/thunderbird/thunderbird-tag-service.js';
import { ThunderbirdMessageActionService } from '../infrastructure/thunderbird/thunderbird-message-action-service.js';
import { ThunderbirdNotificationService } from '../infrastructure/thunderbird/thunderbird-notification-service.js';
import { resolveAiPolicy } from '../domain/privacy-mode.js';
import { settingsRepo, type AiSettings } from '../infrastructure/settings/settings.js';
import { createOllamaClient, resolveModel } from '../infrastructure/ollama/ollama-client-factory.js';
import type { OllamaClient } from '../infrastructure/ollama/ollama-client.js';
import { buildSecurityVerdictPrompt } from '../infrastructure/prompts/security-verdict.prompt.js';
import { securityVerdictHistoryRepo, type SecurityHistoryEntry } from '../infrastructure/ollama/security-verdict-history.js';
import { automaticActionsSettingsRepo } from '../infrastructure/settings/automatic-actions-settings.js';
import { decideAutomaticActions, deterministicActionAuthorization } from '../domain/automatic-actions.js';
import { EmailMessage, truncateSecurityBody } from '../domain/email-message.js';
import type { SenderObservation } from '../domain/sender-profile.js';
import { reconcileSuggestedAction } from '../domain/suggested-action.js';
import { analysisConfidenceOf, hasAnalyzablePrimaryContent } from '../domain/analysis-coverage.js';
import type { AiAuditOutcome, AiAuditRecord } from '../domain/ai-audit.js';
import { responseDigest } from '../shared/response-digest.js';
import { authenticationFailureOf, toHistorySignals } from '../domain/security-history-evidence.js';
import { historyRepo } from '../infrastructure/ollama/ollama-history.js';
import { autoAnalysisStateRepo } from '../infrastructure/scheduling/auto-analysis-state.js';
import { runExclusive } from '../infrastructure/scheduling/analysis-stage-lock.js';
import { securityRolloutSettingsRepo } from '../infrastructure/settings/security-rollout-settings.js';
import { resolveSecurityPolicy } from '../domain/security-rollout.js';
import type { EffectiveSecurityPolicy } from '../domain/security-rollout.js';
import {
  securityPolicyGeneration,
  type SecurityPolicyOperation,
} from '../infrastructure/settings/security-policy-generation.js';

const log = logger.scoped('security');

/**
 * Replaceable collaborators. Production uses the defaults; tests inject a
 * fixed injection score, a fake AI client and a recording tag service.
 */
export interface AnalyzeEmailSecurityDeps {
  detectInjection?: InjectionDetector;
  createAiClient?: (settings: AiSettings) => OllamaClient;
  tagService?: Pick<ThunderbirdTagService, 'applySecurityVerdictTags'>;
}

/**
 * Result of one security analysis run, used by the automatic scheduler to
 * decide the security stage's retry behavior. The AI complement never makes
 * a run fail: an unavailable runtime still yields `success` with the
 * deterministic verdict.
 *
 * - `success`: verdict applied.
 * - `skipped`: `shouldRun` declined (e.g. the stage was completed meanwhile).
 * - `error` / `content`: read, tag or unexpected failure; worth a retry.
 * - `error` / `blocked`: prompt-injection gate; deterministic, never retried.
 */
class HistoryUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'HistoryUnavailableError';
  }
}

export type SecurityOutcome =
  | { outcome: 'success'; messageId: number }
  | { outcome: 'skipped' }
  | { outcome: 'error'; errorKind: 'content' | 'blocked' | 'history_unavailable'; error: Error };

/** Optional controls for one run. */
export interface SecurityExecuteOptions {
  /**
   * Evaluated after any in-flight run on the same message finished and
   * before anything is read. Returning false skips the run.
   */
  shouldRun?: () => Promise<boolean>;
  /**
   * Shows the "security analysis started" notification. Defaults to true; the
   * combined analysis turns it off and announces the start itself.
   */
  announceStart?: boolean;
  /**
   * Expected stable identity for history-triggered reanalysis (#35).
   * Verified after reading the message and before provenance, AI, or effects.
   */
  expectedIdentity?: {
    readonly headerMessageId: string;
    readonly accountId: string;
  };
}

/** Input the AI complement needs. Email text is passed only to the prompt builder. */
interface AiPromptInput {
  subject: string;
  senderDomain: string;
  body: string;
}

/** Result of the optional AI step: its status, and the validated content only when applied. */
interface AiOutcome {
  status: AiComplementStatus;
  content?: Pick<SecurityVerdictContentV2, 'classification' | 'confidence'>;
  observations?: readonly GroundedObservation[];
  /** Audit of the AI step: fixed codes and a digest, never the response text. Absent when AI was disabled. */
  audit?: AiAuditRecord;
}

/** Maps a failed AI request to the reason recorded on the verdict. Fixed codes only. */
export function unavailableReasonOf(error: unknown): AiUnavailableReason {
  if (error instanceof AiParseError || error instanceof AiSchemaError) return 'ai_contract_error';
  if (error instanceof AiTransportError && error.code === 'TIMEOUT') return 'ai_timeout';
  return 'ai_unavailable';
}

/** Auto-trigger notifications only fire at this risk score or above. */
const NOTIFICATION_RISK_THRESHOLD = 61;

/** User-facing reason appended when `constrainClassification` adjusts the AI verdict. */
function adjustmentMessage(reason: ClassificationAdjustmentReason, riskScore: number): string {
  if (reason === 'trust_requires_user_mark') {
    return 'Classificação ajustada: confiança exige marca do usuário.';
  }
  if (reason === 'blocked_overrides_trust') {
    return 'Classificação ajustada: remetente bloqueado não pode ser tratado como confiável.';
  }
  if (reason === 'critical_evidence_overrides_trust') {
    return 'Classificação ajustada: sinal crítico impede o veredito de confiança.';
  }
  if (reason === 'coverage_unknown') {
    return 'Classificação ajustada: autenticação não verificável; sem marca do usuário, não há base para considerar a mensagem segura.';
  }
  if (reason === 'primary_content_unavailable') {
    return 'Classificação ajustada: conteúdo principal ausente ou incompleto; revise a mensagem manualmente.';
  }
  return `Classificação ajustada: os sinais determinísticos não sustentam o veredito (score ${riskScore}).`;
}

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
 * Main flow (MS-17: the deterministic verdict does not depend on the AI):
 * 1. Read the selected email (own read — independent of whatever
 *    organizational classification may have already run on it)
 * 2. Prompt-injection gate (`injectionGate`, bands from `CLAUDE.md`): a score
 *    of 30 or more, or a malformed score, blocks everything. No signals, no
 *    AI, no tags, no verdict, and only a failed history entry is stored. A
 *    score of 1 to 29 proceeds and adds a fixed warning to the reasons.
 * 3. Run the deterministic signal detection, informed by the sender's local
 *    behavioral profile. No AI.
 * 4. Compute the deterministic classification from signals, score and
 *    coverage.
 * 5. Optional AI complement: controlled independently by privacy and rollout.
 *    Candidate validation/grounding is separate from the effective verdict;
 *    only explicit production mode can integrate it, and critical evidence
 *    remains protected by the existing policy.
 * 6. Apply security-dimension tags
 * 6a. Update the sender's local behavioral profile with this observation
 * 7. Show notification with the verdict
 * 8. Save to the security verdict history
 *
 * Never throws — every failure path logs and shows a friendly error
 * (silenced for `trigger: 'auto'`) and returns a `SecurityOutcome`. It is an
 * independent stage (MS-18): the scheduler runs it whether or not the
 * organizational classification succeeded, tracks its own state and
 * retries, and it succeeds with the deterministic verdict when the local
 * runtime is down. Runs on the same message never overlap.
 */
export class AnalyzeEmailSecurityUseCase {
  private readonly emailReader: ThunderbirdEmailReader;
  private readonly tagService: Pick<ThunderbirdTagService, 'applySecurityVerdictTags'>;
  private readonly detectInjection: InjectionDetector | undefined;
  private readonly createAiClient: (settings: AiSettings) => OllamaClient;
  private readonly messageActionService: ThunderbirdMessageActionService;
  private readonly notificationService: ThunderbirdNotificationService;

  constructor(deps: AnalyzeEmailSecurityDeps = {}) {
    this.emailReader = new ThunderbirdEmailReader();
    this.tagService = deps.tagService ?? new ThunderbirdTagService();
    this.detectInjection = deps.detectInjection;
    this.createAiClient = deps.createAiClient ?? createOllamaClient;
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
   * @param options - see `SecurityExecuteOptions`.
   */
  async execute(
    messageId?: number,
    trigger: 'manual' | 'auto' = 'manual',
    options: SecurityExecuteOptions = {}
  ): Promise<SecurityOutcome> {
    const resolvedIdResult = await this.emailReader.resolveTargetMessageId(messageId);
    if (!resolvedIdResult.success) {
      await this.notificationService.showError(resolvedIdResult.error, { silent: trigger === 'auto' });
      return { outcome: 'error', errorKind: 'content', error: resolvedIdResult.error };
    }

    const targetMessageId = resolvedIdResult.value;
    return runExclusive(`security:${targetMessageId}`, async () => {
      if (options.shouldRun && !(await options.shouldRun())) {
        return { outcome: 'skipped' };
      }
      return this.run(targetMessageId, trigger, options);
    });
  }

  /**
   * Provenance of a history write (#35). A manual analysis of a message that already
   * has a verdict is a reanalysis: the new entry points at the previous one and the
   * previous entry is kept.
   */
  private async provenanceFor(
    email: Pick<EmailMessage, 'headerMessageId' | 'accountId'>,
    trigger: 'manual' | 'auto'
  ): Promise<{ trigger: 'manual' | 'auto'; reanalysisOf?: string }> {
    const previous = await securityVerdictHistoryRepo.findLatestForMessageIdentityResult({
      headerMessageId: email.headerMessageId,
      accountId: email.accountId,
    });
    if (!previous.success) {
      throw new HistoryUnavailableError(
        'Não foi possível consultar o histórico para preservar a relação entre vereditos.'
      );
    }
    if (trigger !== 'manual') return { trigger };
    return previous.value ? { trigger, reanalysisOf: previous.value.id } : { trigger };
  }

  private async run(
    messageId: number | undefined,
    trigger: 'manual' | 'auto',
    options: SecurityExecuteOptions
  ): Promise<SecurityOutcome> {
    const silentErrors = trigger === 'auto';
    let policyOperation: SecurityPolicyOperation | undefined;

    try {
      if (options.announceStart !== false) {
        await this.notificationService.showAnalysisStarted({ silent: silentErrors, scope: 'security' });
      }

      const policySnapshot = await runExclusive('security-policy-effects', async () => {
        const [settings, rolloutState] = await Promise.all([
          settingsRepo.getPolicySnapshot(),
          securityRolloutSettingsRepo.get(),
        ]);
        policyOperation = securityPolicyGeneration.beginOperation();
        return { settings, rolloutState };
      });
      const { settings, rolloutState } = policySnapshot;
      const securityPolicy = resolveSecurityPolicy(rolloutState, settings.privacyMode, settings.securityAiEnabled);
      const model = resolveModel(settings);

      const emailResult = await this.emailReader.getSelectedEmail(messageId, { allowMissingText: true });
      if (!emailResult.success) {
        await this.notificationService.showError(emailResult.error, { silent: silentErrors });
        return { outcome: 'error', errorKind: 'content', error: emailResult.error };
      }

      const email = emailResult.value;
      if (
        options.expectedIdentity &&
        (email.headerMessageId.trim() !== options.expectedIdentity.headerMessageId.trim() ||
          email.accountId.trim() !== options.expectedIdentity.accountId.trim())
      ) {
        const identityError = new Error('A mensagem resolvida não corresponde à identidade do veredito selecionado.');
        await this.notificationService.showError(identityError, { silent: silentErrors });
        return { outcome: 'error', errorKind: 'content', error: identityError };
      }
      // Resolve lineage before AI or message effects. If history is unreadable,
      // stop instead of producing a successful but unlinked reanalysis.
      const provenance = await this.provenanceFor(email, trigger);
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
          contentCoverage: email.contentCoverage,
          authenticationResults: email.authenticationResults,
          trustedAuthServIds: authSettings.trustedAuthServIds,
          addressTrust: {
            senderAddress: email.sender,
            byAddress: addressTrustIndexes.byAddress,
            byDomain: addressTrustIndexes.byDomain,
          },
        },
        senderProfile,
        detectInjection: this.detectInjection,
      });

      if (passive.status === 'injection-detected') {
        const injectionCheck = passive.injection;
        log.warn(
          `Prompt injection detected during security analysis of email #${email.id}.`
        );
        const injectionError = new PromptInjectionDetectedError(
          [...(injectionCheck.patterns ?? [])],
          injectionCheck.severity
        );
        await securityVerdictHistoryRepo.add({
          model,
          emailSubject: email.subject,
          emailFrom: email.sender,
          messageId: email.id,
          headerMessageId: email.headerMessageId,
          accountId: email.accountId,
          ...provenance,
          success: false,
          error: injectionError.message,
        });
        await this.notificationService.showError(injectionError, { silent: silentErrors });
        return { outcome: 'error', errorKind: 'blocked', error: injectionError };
      }

      const { signals, riskScore, coverage, injectionWarning } = passive;
      const evidence: DeterministicEvidence = { riskScore, signals, coverage };

      if (injectionWarning) {
        log.warn(
          `Low-severity prompt injection patterns in email #${email.id}; analysis continues with a warning.`
        );
      }

      const deterministicClassification = deterministicClassificationOf(evidence);

      const aiOutcome = await this.consultAi(
        securityPolicy.callAi ? settings : { ...settings, securityAiEnabled: false },
        { subject: email.subject, senderDomain, body: securityBody },
        evidence,
        policyOperation
      );

      // Serialize final validation and all verdict side effects against policy
      // writes. A generation token also rejects work after rollback followed by
      // restoration to a state that happens to equal the original snapshot.
      return await runExclusive('security-policy-effects', async () => {
        const [currentSettings, currentRollout] = await Promise.all([
          settingsRepo.getPolicySnapshot(),
          securityRolloutSettingsRepo.get(),
        ]);
        const currentPolicy = resolveSecurityPolicy(
          currentRollout,
          currentSettings.privacyMode,
          currentSettings.securityAiEnabled
        );
        const complementStillAuthorized = policyOperation?.isCurrent() === true &&
          securityPolicy.callAi && currentPolicy.safe && currentPolicy.callAi &&
          securityPolicy.mode === currentPolicy.mode;
        let effectiveAiOutcome: AiOutcome = complementStillAuthorized
          ? aiOutcome
          : { status: { state: 'skipped', reason: 'disabled' }, audit: undefined };
        const baseVerdict = this.buildVerdict(
          evidence,
          deterministicClassification,
          effectiveAiOutcome,
          currentPolicy
        );
        let verdict: SecurityVerdict = injectionWarning
          ? { ...baseVerdict, reasons: [...baseVerdict.reasons, INJECTION_WARNING_NOTE] }
          : baseVerdict;
        const complementIsCurrent = (): boolean => policyOperation?.isCurrent() === true;
        const useDeterministicVerdict = (): void => {
          effectiveAiOutcome = { status: { state: 'skipped', reason: 'disabled' }, audit: undefined };
          verdict = this.buildVerdict(evidence, deterministicClassification, effectiveAiOutcome, {
            mode: currentPolicy.mode,
            effectiveAi: false,
          });
          if (injectionWarning) verdict = { ...verdict, reasons: [...verdict.reasons, INJECTION_WARNING_NOTE] };
        };
        let tagResult = await this.tagService.applySecurityVerdictTags(email.id, verdict, complementIsCurrent);

        // The rollback latch can change while tag lookup awaits. Discard the
        // candidate and apply only the still-authorized deterministic verdict.
        if (!policyOperation?.isCurrent()) {
          useDeterministicVerdict();
          tagResult = await this.tagService.applySecurityVerdictTags(email.id, verdict);
        }

        if (!tagResult.success) {
          await securityVerdictHistoryRepo.add({
            model,
            emailSubject: email.subject,
            emailFrom: email.sender,
            messageId: email.id,
            headerMessageId: email.headerMessageId,
            accountId: email.accountId,
            ...provenance,
            success: false,
            error: tagResult.error.message,
            classification: verdict.classification,
            aiRecommendation: verdict.aiRecommendation,
            rolloutMode: verdict.rolloutMode,
            deterministicClassification: verdict.deterministicClassification,
            aiStatus: verdict.aiStatus,
            riskScore: verdict.riskScore,
            confidence: verdict.confidence,
            modelConfidence: verdict.modelConfidence,
            summary: verdict.summary,
            reasons: verdict.reasons,
            explanationsVersion: 2,
            observations: verdict.groundedObservations ?? [],
            aiAudit: effectiveAiOutcome.audit,
          }, complementIsCurrent);
          await this.notificationService.showError(tagResult.error, { silent: silentErrors });
          return { outcome: 'error', errorKind: 'content', error: tagResult.error };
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

        const historyEntry: Omit<SecurityHistoryEntry, 'id' | 'timestamp'> = {
          model,
          emailSubject: email.subject,
          emailFrom: email.sender,
          messageId: email.id,
          headerMessageId: email.headerMessageId,
          accountId: email.accountId,
          ...provenance,
          success: true,
          classification: verdict.classification,
          aiRecommendation: verdict.aiRecommendation,
          rolloutMode: verdict.rolloutMode,
          deterministicClassification: verdict.deterministicClassification,
          aiStatus: verdict.aiStatus,
          riskScore: verdict.riskScore,
          confidence: verdict.confidence,
          modelConfidence: verdict.modelConfidence,
          analysisConfidence: verdict.analysisConfidence,
          coverage: verdict.coverage,
          signals: toHistorySignals(verdict.detectedSignals),
          authenticationFailure: verdict.coverage
            ? authenticationFailureOf(verdict.detectedSignals, verdict.coverage)
            : undefined,
          summary: verdict.summary,
          reasons: verdict.reasons,
          explanationsVersion: 2,
          observations: verdict.groundedObservations ?? [],
          aiAudit: effectiveAiOutcome.audit,
        };
        let savedHistoryId = await securityVerdictHistoryRepo.add(historyEntry, complementIsCurrent);
        if (!savedHistoryId && !policyOperation?.isCurrent()) {
          useDeterministicVerdict();
          await this.tagService.applySecurityVerdictTags(email.id, verdict);
          savedHistoryId = await securityVerdictHistoryRepo.add({
            ...historyEntry,
            classification: verdict.classification,
            aiRecommendation: undefined,
            aiStatus: verdict.aiStatus,
            confidence: verdict.confidence,
            modelConfidence: undefined,
            summary: verdict.summary,
            reasons: verdict.reasons,
            observations: [],
            aiAudit: undefined,
            rolloutMode: verdict.rolloutMode,
            deterministicClassification: verdict.deterministicClassification,
          });
        }
        if (!savedHistoryId) {
          const historyError = new Error('Não foi possível salvar o veredito no histórico local.');
          await this.notificationService.showError(historyError, { silent: silentErrors });
          return { outcome: 'error', errorKind: 'content', error: historyError };
        }

        await autoAnalysisStateRepo.setStageState(email.headerMessageId, 'security', {
          state: 'analyzed',
          accountId: email.accountId,
          folderPath: email.folderPath,
        });

        await this.reconcileOrganizationalSuggestion(email.id, verdict.classification, complementIsCurrent);

        // Any awaited local persistence above may have overlapped a rollback.
        // Refresh the displayed/persisted label to deterministic-only before
        // notifying if the earlier generation has since been invalidated.
        if (!policyOperation?.isCurrent()) {
          useDeterministicVerdict();
          await this.tagService.applySecurityVerdictTags(email.id, verdict);
        }

        // An invalidated operation may still finish the deterministic analysis,
        // but it cannot cause external move/junk actions after rollback or any
        // other policy transition, even if the setting is later restored.
        if (policyOperation?.isCurrent()) {
          const automaticActionsDecision = await this.currentAutomaticActionsDecision(
            deterministicClassification, riskScore, signals
          );
          if (automaticActionsDecision.move) {
            const liveDecision = await this.currentAutomaticActionsDecision(deterministicClassification, riskScore, signals);
            if (liveDecision.move && policyOperation?.isCurrent()) {
              await this.messageActionService.moveToAccountJunkFolder(email.id, () => policyOperation?.isCurrent() === true);
            }
          }

          if (automaticActionsDecision.markJunk) {
            const liveDecision = await this.currentAutomaticActionsDecision(deterministicClassification, riskScore, signals);
            if (liveDecision.markJunk && policyOperation?.isCurrent()) {
              await this.messageActionService.markAsJunk(email.id, () => policyOperation?.isCurrent() === true);
            }
          }
        }

        const silentSuccess = trigger === 'auto' && verdict.riskScore < NOTIFICATION_RISK_THRESHOLD;
        await this.notificationService.showSecurityVerdict(verdict, {
          silent: silentSuccess,
          isAuthorized: complementIsCurrent,
        });

        log.info('Security analysis completed successfully.');
        return { outcome: 'success', messageId: email.id };
      });
    } catch (error) {
      if (error instanceof HistoryUnavailableError) {
        log.warn('Security analysis deferred because history storage is unavailable.');
        await this.notificationService.showError(error, { silent: silentErrors });
        return { outcome: 'error', errorKind: 'history_unavailable', error };
      }
      const err =
        error instanceof Error
          ? error
          : new Error('Unexpected error while analyzing email security.');
      log.error('Unexpected error in security use case:', error);
      await this.notificationService.showError(err, { silent: silentErrors });
      return { outcome: 'error', errorKind: 'content', error: err };
    } finally {
      policyOperation?.dispose();
    }
  }

  private async currentAutomaticActionsDecision(
    deterministicClassification: SecurityClassification,
    riskScore: number,
    signals: readonly DetectedSignal[]
  ): Promise<{ move: boolean; markJunk: boolean }> {
    const [aiSettings, rollout, settings] = await Promise.all([
      settingsRepo.getPolicySnapshot(), securityRolloutSettingsRepo.get(), automaticActionsSettingsRepo.get()
    ]);
    const policy = resolveSecurityPolicy(rollout, aiSettings.privacyMode, aiSettings.securityAiEnabled);
    if (!policy.safe || !policy.allowAutomaticActions || rollout?.complementDisabled) return { move: false, markJunk: false };
    return decideAutomaticActions(
      deterministicClassification,
      settings,
      riskScore,
      deterministicActionAuthorization(deterministicClassification, signals)
    );
  }

  /**
   * Optional AI complement. Never throws and never returns a partial result:
   * any failure becomes an `unavailable` status, and the caller keeps the
   * deterministic verdict. Nothing from the failed call is stored.
   */
  private async consultAi(
    settings: AiSettings,
    input: AiPromptInput,
    evidence: DeterministicEvidence,
    policyOperation: SecurityPolicyOperation | undefined
  ): Promise<AiOutcome> {
    if (!hasAnalyzablePrimaryContent(evidence.coverage)) {
      return { status: { state: 'skipped', reason: 'primary_content_unavailable' } };
    }
    if (!policyOperation?.isCurrent() || settings.securityAiEnabled === false || !resolveAiPolicy(settings).allowed) {
      return { status: { state: 'skipped', reason: 'disabled' } };
    }

    let attempts = 0;
    let lastResponse: string | undefined;
    let policyStoppedBeforeRetry = false;
    const auditOf = async (outcome: AiAuditOutcome, code: string): Promise<AiAuditRecord> => {
      if (lastResponse === undefined) return { outcome, code, attempts };
      return {
        outcome,
        code,
        attempts,
        responseLength: lastResponse.length,
        responseDigest: await responseDigest(lastResponse),
      };
    };

    try {
      const prompt = buildSecurityVerdictPrompt({
        subject: input.subject,
        senderDomain: input.senderDomain,
        body: input.body,
        riskScore: evidence.riskScore,
        signals: evidence.signals,
        availableEvidenceIds: availableEvidenceIds(evidence),
      });

      const result = await requestContractResponse(SECURITY_CONTRACT_V2, async () => {
        attempts++;
        const started = await runExclusive('security-policy-effects', async () => {
          const [currentSettings, currentRollout] = await Promise.all([
            settingsRepo.getPolicySnapshot(),
            securityRolloutSettingsRepo.get(),
          ]);
          const currentPolicy = resolveSecurityPolicy(
            currentRollout,
            currentSettings.privacyMode,
            currentSettings.securityAiEnabled
          );
          if (!policyOperation.isCurrent() || !currentPolicy.safe || !currentPolicy.callAi) {
            return { authorized: false as const };
          }
          const client = this.createAiClient(currentSettings);
          return {
            authorized: true as const,
            request: client.chat({ model: resolveModel(currentSettings), prompt, signal: policyOperation.signal }),
          };
        });
        if (!started.authorized) {
          policyStoppedBeforeRetry = true;
          return fail(new AiTransportError('CANCELLED', 'Security AI disabled by the current policy.'));
        }
        const sent = await started.request;
        if (!policyOperation.isCurrent()) {
          policyStoppedBeforeRetry = true;
          return fail(new AiTransportError('CANCELLED', 'Security policy changed during the request.'));
        }
        if (sent.success) lastResponse = sent.value;
        return sent;
      });
      if (policyStoppedBeforeRetry) return { status: { state: 'skipped', reason: 'disabled' } };
      if (result.success) {
        const grounding = groundObservations(result.value.observations, evidence);
        if (!grounding.success) {
          log.warn(`AI explanation discarded (${grounding.code}); using the deterministic verdict.`);
          return {
            status: { state: 'unavailable', reason: 'ai_unsupported_explanation' },
            audit: await auditOf('discarded', grounding.code),
          };
        }
        const { classification, confidence } = result.value;
        return {
          status: { state: 'applied' },
          content: { classification, confidence },
          observations: grounding.observations,
          audit: await auditOf('applied', 'applied'),
        };
      }

      const reason = unavailableReasonOf(result.error);
      log.warn(`AI complement unavailable (${reason}); using the deterministic verdict.`);
      return { status: { state: 'unavailable', reason }, audit: await auditOf('unavailable', reason) };
    } catch (error) {
      const reason = unavailableReasonOf(error);
      log.warn(`AI complement unavailable (${reason}); using the deterministic verdict.`);
      return { status: { state: 'unavailable', reason }, audit: await auditOf('unavailable', reason) };
    }
  }

  /**
   * Applies `reconcileSuggestedAction` to the organizational history entry of
   * this message. The organizational classification runs first and is saved
   * before any security verdict exists, so the reconciliation happens here,
   * where both results meet. Only `suggestedAction` of the newest successful
   * entry for the message can change. Entries with no match are left alone.
   */
  private async reconcileOrganizationalSuggestion(
    messageId: number,
    classification: SecurityClassification,
    isAuthorized: () => boolean = () => true
  ): Promise<void> {
    const entries = await historyRepo.getAll();
    if (!isAuthorized()) return;
    const entry = entries.find(
      (candidate) =>
        candidate.success &&
        candidate.messageId === messageId &&
        candidate.suggestedAction !== undefined
    );
    if (!entry || entry.suggestedAction === undefined) return;

    const reconciled = reconcileSuggestedAction(entry.suggestedAction, classification);
    if (reconciled === entry.suggestedAction) return;

    await historyRepo.update(entry.id, { suggestedAction: reconciled }, isAuthorized);
    if (!isAuthorized()) return;
    logger.info(`Organizational suggested action reconciled with security verdict (#${entry.id}).`);
  }

  /**
   * Builds the effective verdict. Non-production modes keep the deterministic
   * classification and may expose a separately labeled candidate. Production
   * merges validated AI only through `mergeAiProposal`.
   */
  private buildVerdict(
    evidence: DeterministicEvidence,
    deterministicClassification: SecurityClassification,
    outcome: AiOutcome,
    policy: Pick<EffectiveSecurityPolicy, 'mode' | 'effectiveAi'> = { mode: 'production', effectiveAi: true }
  ): SecurityVerdict {
    const { riskScore, signals, coverage } = evidence;
    const analysisConfidence = analysisConfidenceOf(coverage);
    const content = outcome.content;

    if (!content || !policy.effectiveAi) {
      const note = aiStatusNote(outcome.status);
      const reasons = deterministicReasons(evidence);
      if (note) reasons.push(note);
      return {
        groundedObservations: [],
        classification: deterministicClassification,
        deterministicClassification,
        ...(content && policy.mode !== 'shadow' ? { aiRecommendation: content.classification } : {}),
        rolloutMode: policy.mode,
        aiStatus: outcome.status,
        riskScore,
        confidence: analysisConfidence,
        analysisConfidence,
        coverage,
        summary: deterministicSummary(deterministicClassification),
        reasons,
        detectedSignals: signals,
      };
    }

    const classification = mergeAiProposal(deterministicClassification, content.classification, evidence);
    const proposal = constrainClassification(content.classification, riskScore, signals, coverage);
    const observations = outcome.observations ?? [];
    const reasons = [
      ...deterministicReasons(evidence),
      ...observations.map((observation) => observation.text),
    ];
    if (proposal.adjusted && proposal.reason && classification === proposal.classification) {
      reasons.push(adjustmentMessage(proposal.reason, riskScore));
    }
    if (classification !== proposal.classification) {
      reasons.push('Classificação mantida pelos sinais determinísticos.');
    }

    return {
      classification,
      deterministicClassification,
      rolloutMode: policy.mode,
      aiStatus: outcome.status,
      riskScore,
      confidence: analysisConfidence,
      modelConfidence: content.confidence,
      analysisConfidence,
      coverage,
      summary: deterministicSummary(classification),
      reasons,
      groundedObservations: observations.map(({ reasonCode, evidenceIds }) => ({ reasonCode, evidenceIds })),
      detectedSignals: signals,
    };
  }
}
