/**
 * Manual controls over the automatic analysis queue (#29).
 *
 * Semantics, shared by the popup and the tests:
 * - Prioritize: the queued email becomes the next one processed. Nothing else changes.
 * - Skip: the queued email is removed, and each stage still pending becomes
 *   `skipped`, a terminal state. Skipped emails are not analyzed automatically
 *   again. Stages already analyzed keep their results. This is not `ignored`,
 *   which the AI-off rule re-queues later.
 * - Retry: stages in `failed` go back to `not_analyzed` with a fresh attempt
 *   budget, and the email is queued at the front. Only failed stages are reset.
 *
 * An email that is being analyzed right now has already left the queue, so it
 * cannot be skipped or prioritized while it runs. Each action is idempotent: a
 * repeated call on an email that is no longer in the required state returns an
 * error code and changes nothing.
 */

import { autoAnalysisQueueRepo } from './auto-analysis-queue.js';
import { autoAnalysisStateRepo, type AnalysisStage } from './auto-analysis-state.js';

export type QueueActionError = 'invalid_id' | 'not_queued' | 'not_failed';

export type QueueActionResult = { success: true } | { success: false; error: QueueActionError };

const MAX_ID_LENGTH = 512;
const STAGES: readonly AnalysisStage[] = ['organizational', 'security'];

function isValidId(headerMessageId: unknown): headerMessageId is string {
  return typeof headerMessageId === 'string' && headerMessageId.length > 0 && headerMessageId.length <= MAX_ID_LENGTH;
}

export async function prioritizeQueuedEmail(headerMessageId: string): Promise<QueueActionResult> {
  if (!isValidId(headerMessageId)) return { success: false, error: 'invalid_id' };
  const moved = await autoAnalysisQueueRepo.moveToFront(headerMessageId);
  return moved ? { success: true } : { success: false, error: 'not_queued' };
}

export async function skipQueuedEmail(headerMessageId: string): Promise<QueueActionResult> {
  if (!isValidId(headerMessageId)) return { success: false, error: 'invalid_id' };
  const removed = await autoAnalysisQueueRepo.remove(headerMessageId);
  if (!removed) return { success: false, error: 'not_queued' };

  const where = { accountId: removed.accountId, folderPath: removed.folderPath };
  for (const stage of STAGES) {
    if (!(await autoAnalysisStateRepo.isStageTerminal(headerMessageId, stage))) {
      await autoAnalysisStateRepo.setStageState(headerMessageId, stage, { state: 'skipped', ...where });
    }
  }
  return { success: true };
}

export async function retryFailedStages(headerMessageId: string): Promise<QueueActionResult> {
  if (!isValidId(headerMessageId)) return { success: false, error: 'invalid_id' };
  const record = await autoAnalysisStateRepo.get(headerMessageId);
  if (!record) return { success: false, error: 'not_failed' };

  const where = { accountId: record.accountId, folderPath: record.folderPath };
  const failedStages = STAGES.filter((stage) => {
    const current = stage === 'security' ? record.security : { state: record.state };
    return current?.state === 'failed';
  });
  if (failedStages.length === 0) return { success: false, error: 'not_failed' };

  for (const stage of failedStages) {
    await autoAnalysisStateRepo.resetStage(headerMessageId, stage, where);
  }
  if (!(await autoAnalysisQueueRepo.contains(headerMessageId))) {
    await autoAnalysisQueueRepo.enqueue({ headerMessageId, ...where, subject: record.subject, sender: record.sender });
  }
  await autoAnalysisQueueRepo.moveToFront(headerMessageId);
  return { success: true };
}
