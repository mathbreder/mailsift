/**
 * Persistent FIFO queue of emails pending automatic analysis.
 *
 * Storage key: `auto_analysis_queue` -> QueuedEmail[]
 *
 * Never holds the entire mailbox backlog at once — discovery
 * (`auto-analysis-discovery.ts`) refills it incrementally.
 */

import { logger } from '../../shared/logger.js';

const log = logger.scoped('auto-analysis');

export interface QueuedEmail {
  headerMessageId: string;
  accountId: string;
  folderPath: string;
  /** Subject and sender taken from the message header, for the queue view. Absent on older items. */
  subject?: string;
  sender?: string;
}

const STORAGE_KEY = 'auto_analysis_queue';
let mutationTail: Promise<void> = Promise.resolve();
const activeMessages = new Set<string>();

function activeKey(headerMessageId: string, accountId: string): string {
  return JSON.stringify([accountId, headerMessageId]);
}

function findQueueIndex(
  queue: readonly QueuedEmail[],
  headerMessageId: string,
  accountId?: string
): number {
  if (accountId !== undefined) {
    return queue.findIndex(
      (item) => item.headerMessageId === headerMessageId && item.accountId === accountId
    );
  }
  const matches: number[] = [];
  for (let i = 0; i < queue.length; i++) {
    if (queue[i]?.headerMessageId === headerMessageId) matches.push(i);
  }
  return matches.length === 1 ? matches[0] : -1;
}

async function mutate<T>(operation: () => Promise<T>): Promise<T> {
  const result = mutationTail.then(operation, operation);
  mutationTail = result.then(() => undefined, () => undefined);
  return result;
}

async function readAll(): Promise<QueuedEmail[]> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  return Array.isArray(data) ? data : [];
}

async function writeAll(queue: QueuedEmail[]): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: queue });
}

export const autoAnalysisQueueRepo = {
  /**
   * Serializes a multi-step operation with dequeue/enqueue/reorder mutations.
   * Callers commit the supplied in-memory queue only after any coordinated
   * state write has succeeded.
   */
  async withExclusiveMutation<T>(
    operation: (queue: QueuedEmail[], commit: () => Promise<void>) => Promise<T>
  ): Promise<T> {
    return mutate(async () => {
      // Work on a detached snapshot: browser.storage returns cloned values,
      // while lightweight test adapters may return the stored array itself.
      // A failed coordinated write must not mutate the persisted queue before
      // commit() is called.
      const queue = (await readAll()).map((item) => ({ ...item }));
      return operation(queue, () => writeAll(queue));
    });
  },

  async getAll(): Promise<QueuedEmail[]> {
    try {
      return await readAll();
    } catch (error) {
      log.error('Failed to read auto-analysis queue:', error);
      return [];
    }
  },

  async size(): Promise<number> {
    try {
      const queue = await readAll();
      return queue.length;
    } catch (error) {
      log.error('Failed to read auto-analysis queue size:', error);
      return 0;
    }
  },

  async contains(headerMessageId: string, accountId?: string): Promise<boolean> {
    try {
      const queue = await readAll();
      if (accountId !== undefined) {
        return queue.some(
          (item) => item.headerMessageId === headerMessageId && item.accountId === accountId
        );
      }
      return queue.some((item) => item.headerMessageId === headerMessageId);
    } catch (error) {
      log.error('Failed to check auto-analysis queue for message:', error);
      return false;
    }
  },

  /** Adds an item to the back of the queue, unless already present for that account. */
  async enqueue(item: QueuedEmail): Promise<void> {
    try {
      await mutate(async () => {
        if (activeMessages.has(activeKey(item.headerMessageId, item.accountId))) return;
        const queue = await readAll();
        if (
          queue.some(
            (q) => q.headerMessageId === item.headerMessageId && q.accountId === item.accountId
          )
        ) {
          return;
        }
        queue.push(item);
        await writeAll(queue);
      });
    } catch (error) {
      log.error('Failed to enqueue email for auto-analysis:', error);
    }
  },

  /** Removes and returns the item at the front of the queue, or undefined if empty. */
  async dequeue(): Promise<QueuedEmail | undefined> {
    try {
      return await mutate(async () => {
        const queue = await readAll();
        const item = queue.shift();
        if (item) await writeAll(queue);
        return item;
      });
    } catch (error) {
      log.error('Failed to dequeue email for auto-analysis:', error);
      return undefined;
    }
  },

  /** Atomically removes the next item and reserves it for one active worker. */
  async claimNext(): Promise<QueuedEmail | undefined> {
    try {
      return await mutate(async () => {
        const queue = await readAll();
        const index = queue.findIndex(
          (queued) => !activeMessages.has(activeKey(queued.headerMessageId, queued.accountId))
        );
        if (index < 0) return undefined;
        const [item] = queue.splice(index, 1);
        if (!item) return undefined;
        await writeAll(queue);
        activeMessages.add(activeKey(item.headerMessageId, item.accountId));
        return item;
      });
    } catch (error) {
      log.error('Failed to claim email for auto-analysis:', error);
      return undefined;
    }
  },

  /** Releases a worker reservation after processing and any requeue complete. */
  async releaseClaim(headerMessageId: string, accountId?: string): Promise<void> {
    await mutate(async () => {
      if (accountId !== undefined) {
        activeMessages.delete(activeKey(headerMessageId, accountId));
        return;
      }
      for (const key of activeMessages) {
        try {
          const parsed = JSON.parse(key) as [string, string];
          if (parsed[1] === headerMessageId) activeMessages.delete(key);
        } catch {
          // ignore malformed key
        }
      }
    });
  },

  /** Must be checked inside withExclusiveMutation for atomic queue actions. */
  isClaimed(headerMessageId: string, accountId?: string): boolean {
    if (accountId !== undefined) {
      return activeMessages.has(activeKey(headerMessageId, accountId));
    }
    for (const key of activeMessages) {
      try {
        const parsed = JSON.parse(key) as [string, string];
        if (parsed[1] === headerMessageId) return true;
      } catch {
        // ignore
      }
    }
    return false;
  },

  /** Removes a queued item. Returns it, or undefined when it was not queued or ambiguous. */
  async remove(headerMessageId: string, accountId?: string): Promise<QueuedEmail | undefined> {
    try {
      return await mutate(async () => {
        const queue = await readAll();
        const index = findQueueIndex(queue, headerMessageId, accountId);
        if (index < 0) return undefined;
        const [removed] = queue.splice(index, 1);
        await writeAll(queue);
        return removed;
      });
    } catch (error) {
      log.error('Failed to remove email from auto-analysis queue:', error);
      return undefined;
    }
  },

  /** Moves a queued item to the front, so it is the next one processed. False when not queued or ambiguous. */
  async moveToFront(headerMessageId: string, accountId?: string): Promise<boolean> {
    try {
      return await mutate(async () => {
        const queue = await readAll();
        const index = findQueueIndex(queue, headerMessageId, accountId);
        if (index < 0) return false;
        const [item] = queue.splice(index, 1);
        queue.unshift(item);
        await writeAll(queue);
        return true;
      });
    } catch (error) {
      log.error('Failed to prioritize email in auto-analysis queue:', error);
      return false;
    }
  },

  /** Puts an item back at the front of the queue (connection-error retry). */
  async requeueFront(item: QueuedEmail): Promise<void> {
    try {
      await mutate(async () => {
        const queue = await readAll();
        const existingIndex = queue.findIndex(
          (q) => q.headerMessageId === item.headerMessageId && q.accountId === item.accountId
        );
        if (existingIndex >= 0) queue.splice(existingIndex, 1);
        queue.unshift(item);
        await writeAll(queue);
      });
    } catch (error) {
      log.error('Failed to requeue email at front:', error);
    }
  },

  /** Puts an item back at the end of the queue (content-error retry). */
  async requeueBack(item: QueuedEmail): Promise<void> {
    try {
      await mutate(async () => {
        const queue = await readAll();
        if (
          queue.some(
            (q) => q.headerMessageId === item.headerMessageId && q.accountId === item.accountId
          )
        ) {
          return;
        }
        queue.push(item);
        await writeAll(queue);
      });
    } catch (error) {
      log.error('Failed to requeue email at back:', error);
    }
  },
};
