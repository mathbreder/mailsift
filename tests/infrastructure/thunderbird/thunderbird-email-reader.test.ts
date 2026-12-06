import { afterEach, describe, expect, it, vi } from 'vitest';
import { ThunderbirdEmailReader } from '../../../src/infrastructure/thunderbird/thunderbird-email-reader.js';
import { SECURITY_BODY_LIMIT } from '../../../src/domain/email-message.js';
import { MAX_HTML_INPUT_LENGTH } from '../../../src/infrastructure/html/inert-html.js';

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

describe('ThunderbirdEmailReader textStatus and missing-text handling', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the legacy EmptyMessageError for an image-only HTML message by default', async () => {
    installBrowser({
      contentType: 'text/html',
      body: '<html><body><img src="https://example.com/pixel.png" alt=""></body></html>',
    });

    const result = await new ThunderbirdEmailReader().getSelectedEmail(42);

    expect(result.success).toBe(false);
    if (result.success) return;
    expect(result.error.name).toBe('EmptyMessageError');
  });

  it('returns absent status, bounded HTML fields and no remote fetch for an image-only HTML message', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    installBrowser({
      contentType: 'multipart/alternative',
      parts: [
        {
          contentType: 'text/html',
          body: '<html><body><a href="https://example.net/offer"><img src="https://example.com/banner.png" alt=""></a></body></html>',
        },
      ],
    });

    const result = await new ThunderbirdEmailReader().getSelectedEmail(42, { allowMissingText: true });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.textStatus).toBe('absent');
    expect(result.value.textBody).toBe('');
    expect(result.value.securityBodyText).toBe('');
    expect(result.value.links).toEqual([{ text: '', href: 'https://example.net/offer' }]);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('reads no attachment body for an attachment-only message', async () => {
    let attachmentBodyRead = false;
    const attachment: BrowserNS.MessagePart = {
      contentType: 'application/pdf',
      headers: {
        'content-disposition': ['attachment; filename="invoice.pdf"'],
      },
    };
    Object.defineProperty(attachment, 'body', {
      enumerable: true,
      get() {
        attachmentBodyRead = true;
        return '%PDF-synthetic-bytes';
      },
    });
    installBrowser({
      contentType: 'multipart/mixed',
      parts: [attachment],
    });

    const result = await new ThunderbirdEmailReader().getSelectedEmail(42, { allowMissingText: true });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.textStatus).toBe('absent');
    expect(result.value.textBody).toBe('');
    expect(result.value.attachmentNames).toEqual(['invoice.pdf']);
    expect(attachmentBodyRead).toBe(false);
  });

  it('does not read an attachment body even when the message also has plain text', async () => {
    let attachmentBodyRead = false;
    const attachment: BrowserNS.MessagePart = {
      contentType: 'text/plain',
      headers: {
        'content-disposition': ['attachment; filename="notes.txt"'],
      },
    };
    Object.defineProperty(attachment, 'body', {
      enumerable: true,
      get() {
        attachmentBodyRead = true;
        return 'attached text must not be read';
      },
    });
    installBrowser({
      contentType: 'multipart/mixed',
      parts: [{ contentType: 'text/plain', body: 'Synthetic body text.' }, attachment],
    });

    const result = await new ThunderbirdEmailReader().getSelectedEmail(42);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.textStatus).toBe('available');
    expect(result.value.textBody).toBe('Synthetic body text.');
    expect(result.value.attachmentNames).toEqual(['notes.txt']);
    expect(attachmentBodyRead).toBe(false);
  });

  it('reports absent for a truly empty message only when missing text is allowed', async () => {
    installBrowser({ contentType: 'text/plain', body: '   ' });

    const strict = await new ThunderbirdEmailReader().getSelectedEmail(42);
    expect(strict.success).toBe(false);

    const lenient = await new ThunderbirdEmailReader().getSelectedEmail(42, { allowMissingText: true });
    expect(lenient.success).toBe(true);
    if (!lenient.success) return;
    expect(lenient.value.textStatus).toBe('absent');
  });

  it('reports malformed for a multipart node without parts and does not throw', async () => {
    installBrowser({ contentType: 'multipart/alternative' });

    const strict = await new ThunderbirdEmailReader().getSelectedEmail(42);
    expect(strict.success).toBe(false);
    if (strict.success) return;
    expect(strict.error.name).toBe('EmptyMessageError');

    const lenient = await new ThunderbirdEmailReader().getSelectedEmail(42, { allowMissingText: true });
    expect(lenient.success).toBe(true);
    if (!lenient.success) return;
    expect(lenient.value.textStatus).toBe('malformed');
  });

  it('skips malformed child nodes without throwing and keeps recoverable text', async () => {
    installBrowser({
      contentType: 'multipart/mixed',
      parts: [
        null as unknown as BrowserNS.MessagePart,
        42 as unknown as BrowserNS.MessagePart,
        { contentType: 'text/plain', body: 'Recovered synthetic text.' },
      ],
    });

    const result = await new ThunderbirdEmailReader().getSelectedEmail(42);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.textStatus).toBe('available');
    expect(result.value.textBody).toBe('Recovered synthetic text.');
  });

  it('reports malformed when getFull returns no object, without throwing', async () => {
    installBrowser(null as unknown as BrowserNS.MessagePart);

    const strict = await new ThunderbirdEmailReader().getSelectedEmail(42);
    expect(strict.success).toBe(false);

    const lenient = await new ThunderbirdEmailReader().getSelectedEmail(42, { allowMissingText: true });
    expect(lenient.success).toBe(true);
    if (!lenient.success) return;
    expect(lenient.value.textStatus).toBe('malformed');
  });

  it('reports available for text at exactly the security limit and truncated one character above it', async () => {
    const atLimit = 'a'.repeat(SECURITY_BODY_LIMIT);
    installBrowser({ contentType: 'text/plain', body: atLimit });
    const exact = await new ThunderbirdEmailReader().getSelectedEmail(42);
    expect(exact.success && exact.value.textStatus).toBe('available');

    installBrowser({ contentType: 'text/plain', body: atLimit + 'a' });
    const over = await new ThunderbirdEmailReader().getSelectedEmail(42);
    expect(over.success).toBe(true);
    if (!over.success) return;
    expect(over.value.textStatus).toBe('truncated');
    expect(over.value.securityBodyText?.length).toBe(SECURITY_BODY_LIMIT);
  });

  it('reports truncated when the HTML input exceeds the parser limit', async () => {
    const padding = 'x'.repeat(MAX_HTML_INPUT_LENGTH);
    installBrowser({
      contentType: 'multipart/alternative',
      parts: [{ contentType: 'text/html', body: `<p>Start</p>${padding}` }],
    });

    const result = await new ThunderbirdEmailReader().getSelectedEmail(42);

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.textStatus).toBe('truncated');
  });
});
