/**
 * Helpers for listing Thunderbird accounts and folders — used by the
 * auto-analysis discovery step and by the settings UI folder tree.
 */

import { logger } from '../../shared/logger.js';

export interface FolderRef {
  accountId: string;
  folderPath: string;
}

/** Lists all mail accounts with their full folder hierarchy. */
export async function listAccountsWithFolders(): Promise<BrowserNS.MailAccount[]> {
  try {
    return await browser.accounts.list();
  } catch (error) {
    logger.error('Failed to list mail accounts/folders:', error);
    return [];
  }
}

/** Recursively finds the Inbox folder within a folder tree. */
function findInbox(folders: readonly BrowserNS.MailFolder[]): BrowserNS.MailFolder | undefined {
  for (const folder of folders) {
    if (folder.type === 'inbox') {
      return folder;
    }
    if (folder.subFolders) {
      const found = findInbox(folder.subFolders);
      if (found) return found;
    }
  }
  return undefined;
}

/**
 * Recursively finds the Junk folder within a folder tree. Used by the
 * optional automatic actions (move-to-Junk) to resolve a destination
 * without asking the user to pick one.
 */
export function findJunkFolder(
  folders: readonly BrowserNS.MailFolder[]
): BrowserNS.MailFolder | undefined {
  for (const folder of folders) {
    if (folder.type === 'junk') {
      return folder;
    }
    if (folder.subFolders) {
      const found = findJunkFolder(folder.subFolders);
      if (found) return found;
    }
  }
  return undefined;
}

/** Returns the Inbox folder ref for every account, skipping accounts without one. */
export function getInboxFolders(accounts: readonly BrowserNS.MailAccount[]): FolderRef[] {
  const refs: FolderRef[] = [];
  for (const account of accounts) {
    const inbox = findInbox(account.folders);
    if (inbox) {
      refs.push({ accountId: account.id, folderPath: inbox.path });
    }
  }
  return refs;
}

/** Recursively flattens a folder tree into a flat list, depth-first. */
export function flattenFolders(
  folders: readonly BrowserNS.MailFolder[]
): BrowserNS.MailFolder[] {
  const flat: BrowserNS.MailFolder[] = [];
  for (const folder of folders) {
    flat.push(folder);
    if (folder.subFolders) {
      flat.push(...flattenFolders(folder.subFolders));
    }
  }
  return flat;
}

/** Resolves a specific folder object from an account's tree by path. */
export function findFolderByPath(
  folders: readonly BrowserNS.MailFolder[],
  folderPath: string
): BrowserNS.MailFolder | undefined {
  return flattenFolders(folders).find((f) => f.path === folderPath);
}
