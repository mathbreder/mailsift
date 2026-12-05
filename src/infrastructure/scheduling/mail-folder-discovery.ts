/**
 * Helpers for listing Thunderbird accounts and folders — used by the
 * auto-analysis discovery step and by the settings UI folder tree.
 */

import { logger } from '../../shared/logger.js';
import { fail, ok, type Result } from '../../shared/result.js';

const log = logger.scoped('auto-analysis');

export interface FolderRef {
  accountId: string;
  folderPath: string;
}

function describeArgumentType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

/**
 * Checks that a value is a usable MailFolderId (a non-empty string) before it
 * is handed to `messages.list`. Logs only the received type, never the value.
 */
export function validateMailFolderId(folderId: unknown): Result<string> {
  if (typeof folderId === 'string' && folderId.length > 0) {
    return ok(folderId);
  }
  const received = describeArgumentType(folderId);
  log.warn(`messages.list not called: MailFolderId must be a non-empty string (received ${received}).`);
  return fail(new Error(`invalid MailFolderId (received ${received})`));
}

/**
 * Lists the first page of messages in a folder, passing the validated
 * MailFolderId string through unchanged. Returns a failure instead of calling
 * `messages.list` when the id is not a usable string.
 */
export async function listFolderMessagePage(
  folderId: unknown
): Promise<Result<BrowserNS.MailMessageListPart>> {
  const validated = validateMailFolderId(folderId);
  if (!validated.success) return validated;
  try {
    return ok(await browser.messages.list(validated.value));
  } catch (error) {
    return fail(error instanceof Error ? error : new Error(String(error)));
  }
}

/** Lists all mail accounts with their full folder hierarchy. */
export async function listAccountsWithFolders(): Promise<BrowserNS.MailAccount[]> {
  try {
    return await browser.accounts.list(true);
  } catch (error) {
    log.error('Failed to list mail accounts/folders:', error);
    return [];
  }
}

function hasSpecialUse(folder: BrowserNS.MailFolder, use: string): boolean {
  return folder.specialUse?.includes(use) ?? false;
}

/**
 * Top-level folders of an account. Manifest V3 replaced the deprecated
 * `folders` property with `rootFolder`, whose `subFolders` hold the tree.
 */
export function getAccountFolders(account: BrowserNS.MailAccount): BrowserNS.MailFolder[] {
  return account.rootFolder?.subFolders ?? [];
}

/** Recursively finds the Inbox folder within a folder tree. */
function findInbox(folders: readonly BrowserNS.MailFolder[]): BrowserNS.MailFolder | undefined {
  for (const folder of folders) {
    if (hasSpecialUse(folder, 'inbox')) {
      return folder;
    }
    if (folder.subFolders && folder.subFolders.length > 0) {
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
  if (!folders) return undefined;
  for (const folder of folders) {
    if (hasSpecialUse(folder, 'junk')) {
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
    const inbox = findInbox(getAccountFolders(account));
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
  if (!folders) return [];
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
