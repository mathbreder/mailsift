import { ClassifySelectedEmailUseCase } from './classify-selected-email.use-case.js';
import { AnalyzeEmailSecurityUseCase } from './analyze-email-security.use-case.js';
import { ThunderbirdNotificationService } from '../infrastructure/thunderbird/thunderbird-notification-service.js';

export interface FullAnalysisDeps {
  classify?: Pick<ClassifySelectedEmailUseCase, 'execute'>;
  security?: Pick<AnalyzeEmailSecurityUseCase, 'execute'>;
  notificationService?: Pick<ThunderbirdNotificationService, 'showAnalysisStarted'>;
}

/**
 * Classification followed by security analysis for one message. It produces
 * exactly one start notification and one final notification (the security
 * verdict). Errors from either step are still shown.
 */
export class FullAnalysisUseCase {
  private readonly classify: Pick<ClassifySelectedEmailUseCase, 'execute'>;
  private readonly security: Pick<AnalyzeEmailSecurityUseCase, 'execute'>;
  private readonly notificationService: Pick<ThunderbirdNotificationService, 'showAnalysisStarted'>;

  constructor(deps: FullAnalysisDeps = {}) {
    this.classify = deps.classify ?? new ClassifySelectedEmailUseCase();
    this.security = deps.security ?? new AnalyzeEmailSecurityUseCase();
    this.notificationService = deps.notificationService ?? new ThunderbirdNotificationService();
  }

  async execute(messageId?: number): Promise<void> {
    await this.notificationService.showAnalysisStarted({ scope: 'full' });
    await this.classify.execute(messageId, 'manual', { notifySuccess: false });
    await this.security.execute(messageId, 'manual', { announceStart: false });
  }
}
