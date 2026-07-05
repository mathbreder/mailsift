/**
 * Discovers not-yet-analyzed emails and adds them to the persistent
 * queue, a bounded number at a time — never loading an entire mailbox
 * backlog in one pass. Safe to call repeatedly; already-queued or
 * already-terminal messages are skipped.
 */

import { autoAnalysisQueueRepo } from './auto-analysis-queue.js';
import { autoAnalysisStateRepo } from './auto-analysis-state.js';
import {
  getInboxFolders,
  findFolderByPath,
  listAccountsWithFolders,
  type FolderRef,
} from './mail-folder-discovery.js';
import type { AutoAnalysisSettings } from '../settings/auto-analysis-settings.js';
import { logger } from '../../shared/logger.js';

/** Max new items added to the queue per discovery pass. */
const REFILL_CHUNK_SIZE = 20;

interface ResolvedFolder extends FolderRef {
  folder: BrowserNS.MailFolder;
}

/** Resolves the full set of folders to scan: each account's Inbox plus configured extras. */
async function resolveMonitoredFolders(
  settings: AutoAnalysisSettings
): Promise<ResolvedFolder[]> {
  const accounts = await listAccountsWithFolders();
  const inboxRefs = getInboxFolders(accounts);

  const resolved: ResolvedFolder[] = [];

  for (const ref of inboxRefs) {
    const account = accounts.find((a) => a.id === ref.accountId);
    const folder = account ? findFolderByPath(account.folders, ref.folderPath) : undefined;
    if (folder) resolved.push({ ...ref, folder });
  }

  for (const configured of settings.folders) {
    const alreadyResolved = resolved.some(
      (r) => r.accountId === configured.accountId && r.folderPath === configured.folderPath
    );
    if (alreadyResolved) continue;

    const account = accounts.find((a) => a.id === configured.accountId);
    const folder = account ? findFolderByPath(account.folders, configured.folderPath) : undefined;
    if (folder) resolved.push({ ...configured, folder });
  }

  return resolved;
}

/**
 * Scans monitored folders for not-yet-analyzed messages and enqueues up
 * to `REFILL_CHUNK_SIZE` new ones, in whatever order Thunderbird's
 * `messages.list`/`continueList` return them for each folder (the
 * folder's own view order — not guaranteed to be newest-first).
 */
export async function discoverPendingEmails(settings: AutoAnalysisSettings): Promise<void> {
  const folders = await resolveMonitoredFolders(settings);
  let added = 0;

  for (const { accountId, folderPath, folder } of folders) {
    if (added >= REFILL_CHUNK_SIZE) break;

    try {
      let page = await browser.messages.list(folder);

      while (true) {
        for (const message of page.messages) {
          if (added >= REFILL_CHUNK_SIZE) break;

          const headerMessageId = message.headerMessageId;
          const terminal = await autoAnalysisStateRepo.isTerminal(headerMessageId);
          if (terminal) continue;

          const alreadyQueued = await autoAnalysisQueueRepo.contains(headerMessageId);
          if (alreadyQueued) continue;

          await autoAnalysisQueueRepo.enqueue({ headerMessageId, accountId, folderPath });
          added++;
        }

        if (added >= REFILL_CHUNK_SIZE || page.id === null) break;
        page = await browser.messages.continueList(page.id);
      }
    } catch (error) {
      logger.error(`Failed to scan folder ${folderPath} for auto-analysis:`, error);
    }
  }

  logger.info(`Auto-analysis discovery: enqueued ${added} email(s).`);
}
