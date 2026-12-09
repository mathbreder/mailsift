/**
 * Discovers not-yet-analyzed emails and adds them to the persistent
 * queue, a bounded number at a time — never loading an entire mailbox
 * backlog in one pass. Safe to call repeatedly; already-queued or
 * already-terminal messages are skipped.
 */

import { autoAnalysisQueueRepo } from './auto-analysis-queue.js';
import { autoAnalysisStateRepo } from './auto-analysis-state.js';
import {
  getAccountFolders,
  getInboxFolders,
  findFolderByPath,
  listAccountsWithFolders,
  listFolderMessagePage,
  type FolderRef,
} from './mail-folder-discovery.js';
import type { AutoAnalysisSettings } from '../settings/auto-analysis-settings.js';
import { settingsRepo } from '../settings/settings.js';
import { resolveAiPolicy } from '../../domain/privacy-mode.js';
import { logger } from '../../shared/logger.js';

const log = logger.scoped('auto-analysis');

/** Max new items added to the queue per discovery pass. */
const REFILL_CHUNK_SIZE = 20;

interface ResolvedFolder extends FolderRef {
  folder: BrowserNS.MailFolder;
}

/** Metadata-only summary of the account tree, for diagnosing a missing inbox. */
function describeAccounts(accounts: readonly BrowserNS.MailAccount[]): string {
  if (accounts.length === 0) return 'accounts=0';
  return accounts
    .map((account) => {
      const folders = getAccountFolders(account);
      const top = folders
        .map((f: BrowserNS.MailFolder) => `${f.path}[${(f.specialUse ?? []).join('|') || 'none'}]`)
        .join(', ');
      return `account=${account.id} rootFolder=${account.rootFolder ? 'yes' : 'no'} folders=${folders.length} top=${top || '-'}`;
    })
    .join(' ; ');
}

/** Resolves the full set of folders to scan: each account's Inbox plus configured extras. */
async function resolveMonitoredFolders(
  settings: AutoAnalysisSettings
): Promise<ResolvedFolder[]> {
  const accounts = await listAccountsWithFolders();
  const inboxRefs = getInboxFolders(accounts);

  if (inboxRefs.length === 0) {
    log.warn(`Auto-analysis: no inbox resolved. ${describeAccounts(accounts)}`);
  }

  const resolved: ResolvedFolder[] = [];

  for (const ref of inboxRefs) {
    const account = accounts.find((a) => a.id === ref.accountId);
    const folder = account ? findFolderByPath(getAccountFolders(account), ref.folderPath) : undefined;
    if (folder) resolved.push({ ...ref, folder });
  }

  for (const configured of settings.folders) {
    const alreadyResolved = resolved.some(
      (r) => r.accountId === configured.accountId && r.folderPath === configured.folderPath
    );
    if (alreadyResolved) continue;

    const account = accounts.find((a) => a.id === configured.accountId);
    const folder = account ? findFolderByPath(getAccountFolders(account), configured.folderPath) : undefined;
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
  const aiAvailable = resolveAiPolicy(await settingsRepo.get()).allowed;
  let added = 0;

  for (const { accountId, folderPath, folder } of folders) {
    if (added >= REFILL_CHUNK_SIZE) break;

    const stats = { scanned: 0, terminal: 0, queued: 0, enqueued: 0 };

    try {
      const listed = await listFolderMessagePage(folder.id);
      if (!listed.success) {
        throw listed.error;
      }
      let page = listed.value;

      while (true) {
        for (const message of page.messages) {
          if (added >= REFILL_CHUNK_SIZE) break;
          stats.scanned++;

          const headerMessageId = message.headerMessageId;
          const queuedItem = {
            headerMessageId,
            accountId,
            folderPath,
            subject: typeof message.subject === 'string' ? message.subject : undefined,
            sender: typeof message.author === 'string' ? message.author : undefined,
          };
          const result = await autoAnalysisQueueRepo.withExclusiveMutation(async (queue, commit) => {
            if (
              queue.some(
                (item) =>
                  item.headerMessageId === headerMessageId && item.accountId === accountId
              )
            ) {
              return 'queued' as const;
            }
            if (await autoAnalysisStateRepo.isTerminal(headerMessageId, aiAvailable, accountId)) {
              return 'terminal' as const;
            }
            queue.push(queuedItem);
            await commit();
            return 'enqueued' as const;
          });
          if (result === 'terminal') stats.terminal++;
          else if (result === 'queued') stats.queued++;
          else {
            stats.enqueued++;
            added++;
          }
        }

        if (added >= REFILL_CHUNK_SIZE || page.id === null) break;
        page = await browser.messages.continueList(page.id);
      }
    } catch (error) {
      log.error(`Failed to scan folder ${folderPath} for auto-analysis:`, error);
    }

    log.info(
      `Auto-analysis scan ${folderPath} (${accountId}): ` +
      `scanned=${stats.scanned} terminal=${stats.terminal} ` +
      `queued=${stats.queued} enqueued=${stats.enqueued}`
    );
  }

  log.info(`Auto-analysis discovery: enqueued ${added} email(s).`);
}
