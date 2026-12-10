/**
 * Executes the two optional automatic actions on a message: marking it
 * as junk (Thunderbird then applies its own remote-image blocking) and
 * moving it to the account's native Junk folder.
 *
 * SECURITY: Only operates on message metadata/location — never reads
 * or transmits message content.
 */

import { Result, ok, fail } from '../../shared/result.js';
import { logger } from '../../shared/logger.js';
import { listAccountsWithFolders, findJunkFolder, getAccountFolders } from '../scheduling/mail-folder-discovery.js';

const log = logger.scoped('thunderbird');

export class ThunderbirdMessageActionService {
  /**
   * Marks a message as junk. Thunderbird's own junk-handling then
   * blocks remote images for it — no separate content-blocking logic
   * needed here.
   */
  async markAsJunk(messageId: number, isAuthorized: () => boolean = () => true): Promise<Result<void>> {
    try {
      if (!isAuthorized()) return fail(new Error('Automatic action authorization was invalidated.'));
      await browser.messages.update(messageId, { junk: true });
      log.info(`Email #${messageId} marked as junk.`);
      return ok(undefined);
    } catch (error) {
      if (error instanceof Error) return fail(error);
      return fail(new Error('Unknown error while marking email as junk.'));
    }
  }

  /**
   * Moves a message into its own account's native Junk folder.
   * Resolves the account from the message's current folder, then
   * looks up that account's Junk folder — no destination is
   * user-configurable.
   */
  async moveToAccountJunkFolder(messageId: number, isAuthorized: () => boolean = () => true): Promise<Result<void>> {
    try {
      const header = await browser.messages.get(messageId);
      const accountId = header.folder?.accountId;
      if (!accountId) {
        return fail(new Error(`Email #${messageId} has no known account/folder.`));
      }

      const accounts = await listAccountsWithFolders();
      const account = accounts.find((a) => a.id === accountId);
      if (!account) {
        return fail(new Error(`Account "${accountId}" not found.`));
      }

      const junkFolder = findJunkFolder(getAccountFolders(account));
      if (!junkFolder) {
        return fail(new Error(`No Junk folder found for account "${accountId}".`));
      }
      if (!junkFolder.id) {
        return fail(new Error(`Junk folder "${junkFolder.path}" has no MailFolderId.`));
      }

      // Folder discovery is asynchronous. Revalidate after it and immediately
      // before starting the external move so rollback cannot authorize stale work.
      if (!isAuthorized()) return fail(new Error('Automatic action authorization was invalidated.'));
      await browser.messages.move([messageId], junkFolder.id);
      log.info(`Email #${messageId} moved to Junk folder ("${junkFolder.path}").`);
      return ok(undefined);
    } catch (error) {
      if (error instanceof Error) return fail(error);
      return fail(new Error('Unknown error while moving email to Junk folder.'));
    }
  }
}
