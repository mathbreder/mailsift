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
 *   A message already claimed by a worker cannot be retried until it finishes.
 *
 * An email that is being analyzed right now has already left the queue, so it
 * cannot be skipped or prioritized while it runs. Each action is idempotent: a
 * repeated call on an email that is no longer in the required state returns an
 * error code and changes nothing.
 */

import { autoAnalysisQueueRepo } from './auto-analysis-queue.js';
import { autoAnalysisStateRepo } from './auto-analysis-state.js';

export type QueueActionError = 'invalid_id' | 'not_queued' | 'not_failed' | 'in_progress' | 'storage_failed';

export type QueueActionResult = { success: true } | { success: false; error: QueueActionError };

const MAX_ID_LENGTH = 512;
function isValidId(headerMessageId: unknown): headerMessageId is string {
  return typeof headerMessageId === 'string' && headerMessageId.length > 0 && headerMessageId.length <= MAX_ID_LENGTH;
}

export async function prioritizeQueuedEmail(
  headerMessageId: string,
  accountId?: string
): Promise<QueueActionResult> {
  if (!isValidId(headerMessageId)) return { success: false, error: 'invalid_id' };
  const moved = await autoAnalysisQueueRepo.moveToFront(headerMessageId, accountId);
  return moved ? { success: true } : { success: false, error: 'not_queued' };
}

export async function skipQueuedEmail(
  headerMessageId: string,
  accountId?: string
): Promise<QueueActionResult> {
  if (!isValidId(headerMessageId)) return { success: false, error: 'invalid_id' };
  try {
    return await autoAnalysisQueueRepo.withExclusiveMutation(async (queue, commit) => {
      if (autoAnalysisQueueRepo.isClaimed(headerMessageId, accountId)) {
        return { success: false, error: 'in_progress' };
      }
      const matches = queue
        .map((item, idx) => ({ item, idx }))
        .filter(({ item }) =>
          item.headerMessageId === headerMessageId &&
          (accountId === undefined || item.accountId === accountId)
        );
      if (matches.length !== 1) return { success: false, error: 'not_queued' };
      const [item] = queue.splice(matches[0].idx, 1);
      // One state-map write becomes the durable tombstone before queue removal
      // is committed. Discovery rechecks terminal state under the same queue
      // mutation lock, so interrupted skips cannot be re-enqueued.
      await autoAnalysisStateRepo.skipPendingStages(headerMessageId, {
        accountId: item.accountId,
        folderPath: item.folderPath,
      });
      await commit();
      return { success: true };
    });
  } catch {
    return { success: false, error: 'storage_failed' };
  }
}

export async function retryFailedStages(
  headerMessageId: string,
  accountId?: string
): Promise<QueueActionResult> {
  if (!isValidId(headerMessageId)) return { success: false, error: 'invalid_id' };
  try {
    return await autoAnalysisQueueRepo.withExclusiveMutation(async (queue, commit) => {
      if (autoAnalysisQueueRepo.isClaimed(headerMessageId, accountId)) {
        return { success: false, error: 'in_progress' };
      }
      if (!(await autoAnalysisStateRepo.resetFailedStages(headerMessageId, accountId))) {
        return { success: false, error: 'not_failed' };
      }
      const record = await autoAnalysisStateRepo.get(headerMessageId, accountId);
      if (!record) return { success: false, error: 'storage_failed' };
      const existingIndex = queue.findIndex(
        (item) => item.headerMessageId === headerMessageId && item.accountId === record.accountId
      );
      const item = existingIndex >= 0
        ? queue.splice(existingIndex, 1)[0]
        : {
            headerMessageId,
            accountId: record.accountId,
            folderPath: record.folderPath,
            subject: record.subject,
            sender: record.sender,
          };
      queue.unshift(item);
      await commit();
      return { success: true };
    });
  } catch {
    return { success: false, error: 'storage_failed' };
  }
}
