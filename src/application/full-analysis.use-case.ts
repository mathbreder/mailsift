import { ClassifySelectedEmailUseCase } from './classify-selected-email.use-case.js';
import { AnalyzeEmailSecurityUseCase } from './analyze-email-security.use-case.js';
import { ThunderbirdEmailReader } from '../infrastructure/thunderbird/thunderbird-email-reader.js';
import { ThunderbirdNotificationService } from '../infrastructure/thunderbird/thunderbird-notification-service.js';
import type { Result } from '../shared/result.js';

export interface FullAnalysisDeps {
  classify?: Pick<ClassifySelectedEmailUseCase, 'execute'>;
  security?: Pick<AnalyzeEmailSecurityUseCase, 'execute'>;
  notificationService?: Pick<ThunderbirdNotificationService, 'showAnalysisStarted'> &
    Partial<Pick<ThunderbirdNotificationService, 'showError'>>;
  resolveTargetMessageId?: (messageId?: number) => Promise<Result<number>>;
}

/**
 * Classification followed by security analysis for one message. It produces
 * exactly one start notification and one final notification (the security
 * verdict). Errors from either step are still shown.
 */
export class FullAnalysisUseCase {
  private readonly classify: Pick<ClassifySelectedEmailUseCase, 'execute'>;
  private readonly security: Pick<AnalyzeEmailSecurityUseCase, 'execute'>;
  private readonly notificationService: Pick<ThunderbirdNotificationService, 'showAnalysisStarted'> &
    Partial<Pick<ThunderbirdNotificationService, 'showError'>>;
  private readonly resolveTargetMessageId: (messageId?: number) => Promise<Result<number>>;

  constructor(deps: FullAnalysisDeps = {}) {
    this.classify = deps.classify ?? new ClassifySelectedEmailUseCase();
    this.security = deps.security ?? new AnalyzeEmailSecurityUseCase();
    this.notificationService = deps.notificationService ?? new ThunderbirdNotificationService();
    const emailReader = deps.resolveTargetMessageId ? undefined : new ThunderbirdEmailReader();
    this.resolveTargetMessageId =
      deps.resolveTargetMessageId ?? ((messageId?: number) => emailReader!.resolveTargetMessageId(messageId));
  }

  async execute(messageId?: number): Promise<void> {
    const resolvedIdResult = await this.resolveTargetMessageId(messageId);
    if (!resolvedIdResult.success) {
      await this.notificationService.showError?.(resolvedIdResult.error);
      return;
    }
    const targetMessageId = resolvedIdResult.value;
    await this.notificationService.showAnalysisStarted({ scope: 'full' });
    await this.classify.execute(targetMessageId, 'manual', { notifySuccess: false });
    await this.security.execute(targetMessageId, 'manual', { announceStart: false });
  }
}
