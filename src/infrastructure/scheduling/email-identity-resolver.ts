import { logger } from '../../shared/logger.js';

/**
 * Resolves a `headerMessageId` (the RFC 822 Message-ID header, stable
 * across sessions) back to Thunderbird's current numeric message id,
 * required by APIs like `messages.get`/`messages.update` which only
 * accept numeric ids. Returns undefined if the message no longer exists
 * where expected (moved or deleted since it was queued).
 */
export async function resolveMessageId(headerMessageId: string): Promise<number | undefined> {
  try {
    const result = await browser.messages.query({ headerMessageId });
    return result.messages[0]?.id;
  } catch (error) {
    logger.error(`Failed to resolve message id for ${headerMessageId}:`, error);
    return undefined;
  }
}
