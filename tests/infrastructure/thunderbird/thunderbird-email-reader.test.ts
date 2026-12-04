import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThunderbirdEmailReader } from '../../../src/infrastructure/thunderbird/thunderbird-email-reader.js';

const header = {
  id: 42,
  subject: 'Synthetic security sample',
  author: 'sender@example.org',
  recipients: [],
  date: new Date('2026-01-01T00:00:00Z'),
  flagged: false,
  tags: [],
  read: false,
  headerMessageId: '<sample@example.org>',
  folder: { path: '/Inbox', accountId: 'account-1', name: 'Inbox' },
};

function installBrowser(full: BrowserNS.MessagePart): void {
  Object.assign(globalThis, {
    browser: {
      messages: {
        get: vi.fn(async () => header),
        getFull: vi.fn(async () => full),
      },
    },
  });
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'browser');
  vi.restoreAllMocks();
});

describe('ThunderbirdEmailReader security extraction fields', () => {
  it('returns HTML form actions, password fields and plain-text URLs on EmailMessage', async () => {
    installBrowser({
      contentType: 'multipart/alternative',
      parts: [
        {
          contentType: 'text/plain',
          body: 'Review this request at https://portal.example.org/review.',
        },
        {
          contentType: 'text/html',
          body: '<a href="https://portal.example.org/link">Open</a><form action="https://portal.example.org/submit"><input type="password"><input type="PASSWORD"></form>',
        },
      ],
    });

    const result = await new ThunderbirdEmailReader().getSelectedEmail(42);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.formActions).toEqual(['https://portal.example.org/submit']);
    expect(result.value.hasPasswordField).toBe(true);
    expect(result.value.passwordFieldCount).toBe(2);
    expect(result.value.plainTextUrls).toEqual(['https://portal.example.org/review']);
    expect(result.value.links).toEqual([
      { text: 'Open', href: 'https://portal.example.org/link' },
    ]);
  });

  it('returns empty form and URL collections for a plain-text message without password fields', async () => {
    installBrowser({ contentType: 'text/plain', body: 'No URL is present in this message.' });

    const result = await new ThunderbirdEmailReader().getSelectedEmail(42);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.formActions).toEqual([]);
    expect(result.value.hasPasswordField).toBe(false);
    expect(result.value.passwordFieldCount).toBe(0);
    expect(result.value.plainTextUrls).toEqual([]);
    expect(result.value.links).toEqual([]);
  });
});
