import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStub, removeBrowserStub } from '../../support/browser-stub';
import { listFolderMessagePage } from '../../../src/infrastructure/scheduling/mail-folder-discovery';

const PAGE: BrowserNS.MailMessageListPart = { id: null, messages: [] };

let list: ReturnType<typeof vi.fn>;
let warn: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  const stub = installBrowserStub();
  list = vi.fn(async () => PAGE);
  Object.assign(stub, { messages: { list } });
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  warn.mockRestore();
  removeBrowserStub();
});

describe('listFolderMessagePage', () => {
  it('passes a valid string MailFolderId through to messages.list unchanged', async () => {
    const result = await listFolderMessagePage('folder-id-123');

    expect(list).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledWith('folder-id-123');
    expect(result).toEqual({ success: true, value: PAGE });
  });

  it('rejects an undefined folder id before calling messages.list', async () => {
    const result = await listFolderMessagePage(undefined);

    expect(list).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
  });

  it('rejects a folder object (the pre-MV3 argument shape) before calling messages.list', async () => {
    const folderObject = { id: 'folder-id-123', name: 'Inbox', path: 'Inbox', accountId: 'acc1' };
    const result = await listFolderMessagePage(folderObject);

    expect(list).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
  });

  it.each([null, '', ['folder-id-123'], 42])(
    'rejects a non-usable folder id (%j) before calling messages.list',
    async (value) => {
      const result = await listFolderMessagePage(value);

      expect(list).not.toHaveBeenCalled();
      expect(result.success).toBe(false);
    }
  );

  it('logs only the received type, never the rejected value', async () => {
    await listFolderMessagePage({ path: 'Private/Sensitive-Folder' });

    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0]?.join(' '));
    expect(logged).toContain('received object');
    expect(logged).not.toContain('Sensitive-Folder');
  });

  it('converts a messages.list rejection into a failure result instead of throwing', async () => {
    list.mockRejectedValueOnce(new Error('Incorrect argument types'));

    const result = await listFolderMessagePage('folder-id-123');

    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.message).toBe('Incorrect argument types');
    }
  });
});
