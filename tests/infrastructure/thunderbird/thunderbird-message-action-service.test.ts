import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThunderbirdMessageActionService } from '../../../src/infrastructure/thunderbird/thunderbird-message-action-service.js';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ThunderbirdMessageActionService policy revalidation', () => {
  it('does not move a message when authorization is revoked during folder discovery', async () => {
    let releaseAccounts!: (accounts: BrowserNS.MailAccount[]) => void;
    const accounts = new Promise<BrowserNS.MailAccount[]>((resolve) => {
      releaseAccounts = resolve;
    });
    const move = vi.fn(async () => undefined);
    vi.stubGlobal('browser', {
      messages: {
        get: vi.fn(async () => ({ folder: { accountId: 'account-1' } })),
        move,
      },
      accounts: { list: vi.fn(() => accounts) },
    });
    let authorized = true;
    const pending = new ThunderbirdMessageActionService().moveToAccountJunkFolder(42, () => authorized);

    authorized = false;
    releaseAccounts([{
      id: 'account-1',
      rootFolder: { subFolders: [{ id: 'junk-folder', path: '/Junk', specialUse: ['junk'] }] },
    } as BrowserNS.MailAccount]);

    const result = await pending;
    expect(result.success).toBe(false);
    expect(move).not.toHaveBeenCalled();
  });

  it('does not mark a message when its authorization has already been revoked', async () => {
    const update = vi.fn(async () => undefined);
    vi.stubGlobal('browser', { messages: { update } });

    const result = await new ThunderbirdMessageActionService().markAsJunk(42, () => false);

    expect(result.success).toBe(false);
    expect(update).not.toHaveBeenCalled();
  });
});
