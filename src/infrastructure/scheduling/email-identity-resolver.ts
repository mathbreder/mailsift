import { logger } from '../../shared/logger.js';

const log = logger.scoped('auto-analysis');

/**
 * Resolves an account-qualified `headerMessageId` (the RFC 822 Message-ID
 * header, stable across sessions) back to Thunderbird's current numeric
 * message id, required by APIs like `messages.get`/`messages.update`.
 *
 * Rejects cross-account mismatches and ambiguous multi-copy matches rather
 * than picking the first result, returning undefined when no single exact
 * target can be verified.
 */
export async function resolveMessageId(
  headerMessageId: string,
  accountId?: string,
  folderPath?: string
): Promise<number | undefined> {
  try {
    const result = await browser.messages.query({ headerMessageId });
    const messages = result.messages ?? [];
    let candidates = accountId !== undefined
      ? messages.filter((msg) => msg.folder?.accountId === accountId)
      : messages;

    if (accountId === undefined && candidates.length > 1) {
      const distinctAccounts = new Set(candidates.map((msg) => msg.folder?.accountId ?? ''));
      if (distinctAccounts.size > 1) return undefined;
    }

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
