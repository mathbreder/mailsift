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
}

const STORAGE_KEY = 'auto_analysis_queue';

async function readAll(): Promise<QueuedEmail[]> {
  const result = await browser.storage.local.get(STORAGE_KEY);
  const data = result[STORAGE_KEY];
  return Array.isArray(data) ? data : [];
}

async function writeAll(queue: QueuedEmail[]): Promise<void> {
  await browser.storage.local.set({ [STORAGE_KEY]: queue });
}

export const autoAnalysisQueueRepo = {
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

  async contains(headerMessageId: string): Promise<boolean> {
    try {
      const queue = await readAll();
      return queue.some((item) => item.headerMessageId === headerMessageId);
    } catch (error) {
      log.error('Failed to check auto-analysis queue for message:', error);
      return false;
    }
  },

  /** Adds an item to the back of the queue, unless already present. */
  async enqueue(item: QueuedEmail): Promise<void> {
    try {
      const queue = await readAll();
      if (queue.some((q) => q.headerMessageId === item.headerMessageId)) {
        return;
      }
      queue.push(item);
      await writeAll(queue);
    } catch (error) {
      log.error('Failed to enqueue email for auto-analysis:', error);
    }
  },

  /** Removes and returns the item at the front of the queue, or undefined if empty. */
  async dequeue(): Promise<QueuedEmail | undefined> {
    try {
      const queue = await readAll();
      const item = queue.shift();
      if (item) {
        await writeAll(queue);
      }
      return item;
    } catch (error) {
      log.error('Failed to dequeue email for auto-analysis:', error);
      return undefined;
    }
  },

  /** Puts an item back at the front of the queue (connection-error retry). */
  async requeueFront(item: QueuedEmail): Promise<void> {
    try {
      const queue = await readAll();
      queue.unshift(item);
      await writeAll(queue);
    } catch (error) {
      log.error('Failed to requeue email at front:', error);
    }
  },

  /** Puts an item back at the end of the queue (content-error retry). */
  async requeueBack(item: QueuedEmail): Promise<void> {
    try {
      const queue = await readAll();
      queue.push(item);
      await writeAll(queue);
    } catch (error) {
      log.error('Failed to requeue email at back:', error);
    }
  },
};
