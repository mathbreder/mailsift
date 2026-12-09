import { logger } from '../../shared/logger.js';

const log = logger.scoped('auto-analysis');

const MAX_RESOLVE_PAGES = 20;

/**
 * Resolves an account-qualified `headerMessageId` (the RFC 822 Message-ID
 * header, stable across sessions) back to Thunderbird's current numeric
 * message id, required by APIs like `messages.get`/`messages.update`.
 *
 * Exhausts paginated `query` + `continueList` results (up to a bounded page
 * cap) before declaring uniqueness, and fails closed (`undefined`) on
 * cross-account mismatches, duplicate copies, continuation errors, or cap
 * exhaustion.
 */
export async function resolveMessageId(
  headerMessageId: string,
  accountId?: string,
  folderPath?: string
): Promise<number | undefined> {
  try {
    let page = await browser.messages.query({ headerMessageId });
    const collected: Array<{ id: number; folder?: { accountId: string; path: string } }> = [];
    let pagesRead = 0;

    while (true) {
      pagesRead++;
      const messages = page.messages ?? [];
      for (const msg of messages) {
        if (accountId === undefined || msg.folder?.accountId === accountId) {
          collected.push(msg);
        }
      }
      if (accountId === undefined) {
        const distinctAccounts = new Set(collected.map((msg) => msg.folder?.accountId ?? ''));
        if (distinctAccounts.size > 1) return undefined;
      }
      if (!page.id) break;
      if (pagesRead >= MAX_RESOLVE_PAGES) return undefined;
      page = await browser.messages.continueList(page.id);
    }

    let candidates = collected;
    if (candidates.length > 1 && folderPath !== undefined) {
      const inFolder = candidates.filter((msg) => msg.folder?.path === folderPath);
      if (inFolder.length > 0) candidates = inFolder;
    }

    if (candidates.length !== 1) return undefined;
    return candidates[0]?.id;
  } catch (error) {
    log.error(`Failed to resolve message id for ${headerMessageId}:`, error);
    return undefined;
  }
}
