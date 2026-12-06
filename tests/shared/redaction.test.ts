import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_MODEL_VALUE_LENGTH,
  MAX_STORED_ERROR_LENGTH,
  REDACTED_CREDENTIAL,
  REDACTED_EMAIL,
  REDACTED_URL,
  buildLogExport,
  describeModelValue,
  migrateLegacyEntries,
  redactLogLines,
  redactSettingsForExport,
  redactText,
  redactUrl,
  stripLegacyContent,
  stripUrlQueryAndFragment,
} from '../../src/shared/redaction';
import { logger, readLogBuffer } from '../../src/shared/logger';
import { installBrowserStub, removeBrowserStub } from '../support/browser-stub';
import {
  SYNTHETIC_SECRET_MARKERS,
  legacyClassificationRecord,
  legacySecurityRecord,
  syntheticEmail,
} from '../fixtures/synthetic-email';

const TOKEN_URL = 'https://example.com/reset/abc123?token=SYNTHETIC-TOKEN#frag';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

describe('redactUrl', () => {
  it('keeps only scheme and host for a URL with path, query and fragment', () => {
    expect(redactUrl(TOKEN_URL)).toBe('https://example.com');
  });

  it('keeps the port and drops userinfo', () => {
    expect(redactUrl('http://user:secret@example.com:8080/a?b=c')).toBe(
      'http://example.com:8080'
    );
  });

  it('leaves an already-minimal URL in the same shape', () => {
    expect(redactUrl('https://example.com')).toBe('https://example.com');
  });

  it('lowercases the host as the URL parser does', () => {
    expect(redactUrl('HTTPS://Example.COM/x')).toBe('https://example.com');
  });

  it('returns the placeholder for malformed input', () => {
    expect(redactUrl('not a url')).toBe(REDACTED_URL);
    expect(redactUrl('')).toBe(REDACTED_URL);
    expect(redactUrl('https://')).toBe(REDACTED_URL);
    expect(redactUrl(42 as unknown as string)).toBe(REDACTED_URL);
  });

  it('returns the placeholder for URLs without a host', () => {
    expect(redactUrl('mailto:alice@example.com')).toBe(REDACTED_URL);
    expect(redactUrl('javascript:void(0)')).toBe(REDACTED_URL);
  });
});

describe('redactText', () => {
  it('replaces URLs and reduces them to scheme and host', () => {
    expect(redactText(`Open ${TOKEN_URL} now`)).toBe('Open https://example.com now');
  });

  it('replaces email addresses', () => {
    expect(redactText('Contact carol@example.com today')).toBe(
      `Contact ${REDACTED_EMAIL} today`
    );
  });

  it('handles several URLs and emails in one string', () => {
    const out = redactText(
      'a@example.com http://example.net/x?y=1 and https://example.com/p#q b@example.com'
    );
    expect(out).toBe(
      `${REDACTED_EMAIL} http://example.net and https://example.com ${REDACTED_EMAIL}`
    );
  });

  it('does not change text that has no URL or email', () => {
    const text = 'Plain status: 3 items processed.';
    expect(redactText(text)).toBe(text);
  });

  it('returns an empty string for non-string input', () => {
    expect(redactText(undefined as unknown as string)).toBe('');
    expect(redactText(null as unknown as string)).toBe('');
  });

  it('handles an empty string', () => {
    expect(redactText('')).toBe('');
  });
});

describe('stripUrlQueryAndFragment', () => {
  it('keeps the path and removes query, fragment and userinfo', () => {
    expect(stripUrlQueryAndFragment('https://user:pw@example.com/api/v1?key=SYNTHETIC-TOKEN#x')).toBe(
      'https://example.com/api/v1'
    );
  });

  it('leaves a clean URL unchanged in meaning', () => {
    expect(stripUrlQueryAndFragment('http://localhost:11434')).toBe('http://localhost:11434/');
  });

  it('keeps an empty string empty', () => {
    expect(stripUrlQueryAndFragment('')).toBe('');
    expect(stripUrlQueryAndFragment('   ')).toBe('');
  });

  it('returns the placeholder for unparseable input', () => {
    expect(stripUrlQueryAndFragment('::not-a-url::')).toBe(REDACTED_URL);
  });
});

describe('stripLegacyContent', () => {
  it('removes raw, prompt and response fields', () => {
    const out = stripLegacyContent({
      id: 'x',
      raw: { prompt: 'p', response: 'r' },
      prompt: 'top-level prompt',
      response: 'top-level response',
    });
    expect(out).toEqual({ id: 'x' });
  });

  it('keeps the subject and the sender, which the UI needs', () => {
    const out = stripLegacyContent({
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
    });
    expect(out).toEqual({ emailSubject: syntheticEmail.subject, emailFrom: syntheticEmail.from });
  });

  it('redacts URLs and emails in error and summary', () => {
    const out = stripLegacyContent({
      error: `failed at ${TOKEN_URL}`,
      summary: 'write to carol@example.com',
    });
    expect(out).toEqual({
      error: 'failed at https://example.com',
      summary: `write to ${REDACTED_EMAIL}`,
    });
  });

  it('redacts URLs inside reasons, keeping non-string reasons as they are', () => {
    const out = stripLegacyContent({
      reasons: [`see ${TOKEN_URL}`, 7],
    });
    expect(out).toEqual({ reasons: ['see https://example.com', 7] });
  });

  it('reduces url-type threat-intel targets and reportUrl, and redacts summaries', () => {
    const out = stripLegacyContent({
      threatIntel: {
        checkedAt: '2026-01-01T00:00:00.000Z',
        findings: [
          {
            provider: 'urlscan',
            target: TOKEN_URL,
            targetType: 'url',
            found: true,
            reportUrl: 'https://urlscan.io/result/abc/?q=SYNTHETIC-TOKEN',
            summary: `hit ${TOKEN_URL}`,
          },
          { provider: 'virustotal', target: 'example.com', targetType: 'domain', found: false, summary: 'ok' },
        ],
      },
    }) as { threatIntel: { findings: Array<Record<string, unknown>> } };

    expect(out.threatIntel.findings[0]).toEqual({
      provider: 'urlscan',
      target: 'https://example.com',
      targetType: 'url',
      found: true,
      reportUrl: 'https://urlscan.io',
      summary: 'hit https://example.com',
    });
    expect(out.threatIntel.findings[1]).toEqual({
      provider: 'virustotal',
      target: 'example.com',
      targetType: 'domain',
      found: false,
      summary: 'ok',
    });
  });

  it('does not mutate its input', () => {
    const input = { raw: { prompt: 'p', response: 'r' }, error: TOKEN_URL };
    const snapshot = JSON.stringify(input);
    stripLegacyContent(input);
    expect(JSON.stringify(input)).toBe(snapshot);
  });

  it('returns non-object input unchanged', () => {
    expect(stripLegacyContent(null)).toBeNull();
    expect(stripLegacyContent('plain')).toBe('plain');
    expect(stripLegacyContent(42)).toBe(42);
    const list = [1, 2];
    expect(stripLegacyContent(list)).toBe(list);
  });

  it('leaves a clean record structurally equal', () => {
    const clean = { id: 'x', error: 'Ollama offline', summary: 'Resumo sem dados' };
    expect(stripLegacyContent(clean)).toEqual(clean);
  });

  it('removes all content from the legacy classification fixture', () => {
    const out = JSON.stringify(stripLegacyContent(legacyClassificationRecord));
    for (const marker of SYNTHETIC_SECRET_MARKERS) {
      expect(out).not.toContain(marker);
    }
  });

  it('removes all content from the legacy security fixture', () => {
    const out = JSON.stringify(stripLegacyContent(legacySecurityRecord));
    for (const marker of SYNTHETIC_SECRET_MARKERS) {
      expect(out).not.toContain(marker);
    }
  });
});

describe('migrateLegacyEntries', () => {
  it('reports no change for clean entries', () => {
    const entries = [{ id: 'a', summary: 'ok' }];
    const result = migrateLegacyEntries(entries);
    expect(result.changed).toBe(false);
    expect(result.entries).toEqual(entries);
  });

  it('reports a change when any entry carries legacy content', () => {
    const result = migrateLegacyEntries([{ id: 'a' }, legacyClassificationRecord]);
    expect(result.changed).toBe(true);
    expect(result.entries[1]).not.toHaveProperty('raw');
  });

  it('handles an empty list', () => {
    expect(migrateLegacyEntries([])).toEqual({ entries: [], changed: false });
  });

  it('drops non-object entries as corrupt and reports a change', () => {
    const result = migrateLegacyEntries(['junk', null, 3, { id: 'ok' }]);
    expect(result).toEqual({ entries: [{ id: 'ok' }], changed: true });
  });
});

describe('redactLogLines', () => {
  it('redacts URLs and emails in each line', () => {
    const result = redactLogLines([`fetch ${TOKEN_URL}`, 'mail carol@example.com']);
    expect(result).toEqual({
      lines: ['fetch https://example.com', `mail ${REDACTED_EMAIL}`],
      changed: true,
    });
  });

  it('reports no change for clean lines', () => {
    expect(redactLogLines(['[Mailsift] ok'])).toEqual({ lines: ['[Mailsift] ok'], changed: false });
  });

  it('drops non-string entries and reports a change', () => {
    expect(redactLogLines(['ok', 5, null])).toEqual({ lines: ['ok'], changed: true });
  });

  it('handles an empty list', () => {
    expect(redactLogLines([])).toEqual({ lines: [], changed: false });
  });
});

describe('buildLogExport', () => {
  it('produces newline-terminated, redacted text', () => {
    const text = buildLogExport([`GET ${TOKEN_URL}`, 'done']);
    expect(text).toBe('GET https://example.com\ndone\n');
    expect(text).not.toContain('SYNTHETIC-TOKEN');
  });

  it('produces a single newline for an empty buffer', () => {
    expect(buildLogExport([])).toBe('\n');
  });

  it('removes email addresses and query tokens from every line', () => {
    const text = buildLogExport([
      'Email #1 resolved.',
      'Reply to carol@example.com',
      `Reset ${TOKEN_URL}`,
    ]);
    expect(text).not.toContain('carol@example.com');
    expect(text).not.toContain('SYNTHETIC-TOKEN');
    expect(text).not.toContain('#frag');
  });
});

describe('redactSettingsForExport', () => {
  it('removes API keys from AI and threat-intel settings', () => {
    const ai = redactSettingsForExport({ provider: 'openrouter', apiKey: 'sk-SYNTHETIC', baseUrl: 'https://openrouter.ai/api/v1' });
    const ti = redactSettingsForExport({ enabled: true, virusTotalApiKey: 'vt-SYNTHETIC' });
    expect(ai).toEqual({ provider: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1' });
    expect(ti).toEqual({ enabled: true });
  });

  it('strips query and fragment from baseUrl so a token cannot leak', () => {
    const out = redactSettingsForExport({ baseUrl: 'https://proxy.example.com/v1?key=SYNTHETIC-TOKEN' });
    expect(out.baseUrl).toBe('https://proxy.example.com/v1');
  });

  it('does not mutate its input', () => {
    const input = { apiKey: 'sk-SYNTHETIC', baseUrl: 'http://localhost:11434' };
    redactSettingsForExport(input);
    expect(input.apiKey).toBe('sk-SYNTHETIC');
  });

  it('returns non-object input unchanged', () => {
    expect(redactSettingsForExport(null as unknown as object)).toBeNull();
  });

  it('leaves settings without credentials or URLs unchanged', () => {
    const settings = { enabled: false, folders: [] };
    expect(redactSettingsForExport(settings)).toEqual(settings);
  });
});

describe('logger and log buffer', () => {
  let consoleLines: string[];
  let original: { info: typeof console.info; warn: typeof console.warn; error: typeof console.error };

  beforeEach(() => {
    installBrowserStub();
    consoleLines = [];
    original = { info: console.info, warn: console.warn, error: console.error };
    const capture = (...args: unknown[]) => {
      consoleLines.push(args.map(String).join(' '));
    };
    console.info = capture;
    console.warn = capture;
    console.error = capture;
  });

  afterEach(() => {
    console.info = original.info;
    console.warn = original.warn;
    console.error = original.error;
    removeBrowserStub();
  });

  it('redacts URL tokens and emails before the console and the buffer', async () => {
    logger.error(`Ollama failed for ${TOKEN_URL} (carol@example.com)`);
    await flush();

    const buffer = await readLogBuffer();
    expect(buffer).toHaveLength(1);
    expect(buffer[0]).toContain('https://example.com');
    expect(buffer[0]).toContain(REDACTED_EMAIL);
    expect(buffer[0]).not.toContain('SYNTHETIC-TOKEN');
    expect(buffer[0]).not.toContain('carol@example.com');
    expect(consoleLines.join('\n')).not.toContain('SYNTHETIC-TOKEN');
  });

  it('logs only the message id for email metadata, never the subject', async () => {
    logger.emailMeta(42);
    await flush();

    const buffer = await readLogBuffer();
    expect(buffer[0]).toContain('Email #42');
    expect(buffer.join('\n')).not.toContain('subject=');
    expect(buffer.join('\n')).not.toContain(syntheticEmail.subject);
  });

  it('keeps ordinary messages readable', async () => {
    logger.info('Classification completed successfully.');
    await flush();

    const buffer = await readLogBuffer();
    expect(buffer[0]).toMatch(/ INFO \[core\] Classification completed successfully\.$/);
  });

  it('sanitizes legacy lines once on read and writes them back', async () => {
    const seeded = [`2026-01-01T00:00:00.000Z INFO old ${TOKEN_URL}`, 'clean line'];
    await browser.storage.local.set({ debug_log_buffer: seeded });

    const first = await readLogBuffer();
    expect(first[0]).toBe('2026-01-01T00:00:00.000Z INFO old https://example.com');
    expect(first[1]).toBe('clean line');

    const stored = await browser.storage.local.get('debug_log_buffer');
    expect(JSON.stringify(stored)).not.toContain('SYNTHETIC-TOKEN');
  });

  it('exports a buffer that holds legacy content without that content', async () => {
    await browser.storage.local.set({
      debug_log_buffer: [`legacy ${TOKEN_URL}`, 'legacy carol@example.com'],
    });

    const exported = buildLogExport(await readLogBuffer());
    expect(exported).not.toContain('SYNTHETIC-TOKEN');
    expect(exported).not.toContain('carol@example.com');
  });

  it('ignores a non-array buffer value', async () => {
    await browser.storage.local.set({ debug_log_buffer: 'corrupt' });
    await expect(readLogBuffer()).resolves.toEqual([]);
  });

  it('keeps a token placed after parentheses or in a serialized key out of the console and buffer', async () => {
    logger.warn(`Retry ${TOKEN_URL.replace('/reset/abc123?', '/a(b)?')} with ${JSON.stringify({ apiKey: 'SYNTHETIC-TOKEN-KEY' })}`);
    await flush();

    const buffer = await readLogBuffer();
    expect(buffer.join('\n')).not.toContain('SYNTHETIC-TOKEN');
    expect(buffer.join('\n')).toContain(REDACTED_CREDENTIAL);
    expect(consoleLines.join('\n')).not.toContain('SYNTHETIC-TOKEN');
  });
});

describe('URL token edge cases', () => {
  it('redacts a token placed after parentheses, brackets or quotes', () => {
    expect(redactText('see https://example.com/a(b)?token=SYNTHETIC-TOKEN')).toBe(
      'see https://example.com'
    );
    expect(redactText('see https://example.com/[v]?token=SYNTHETIC-TOKEN')).toBe(
      'see https://example.com'
    );
    expect(redactText("see 'https://example.com/x'y?token=SYNTHETIC-TOKEN'")).toBe(
      "see 'https://example.com'"
    );
  });

  it('keeps sentence punctuation that follows a URL', () => {
    expect(redactText('open https://example.com/a?token=SYNTHETIC-TOKEN.')).toBe(
      'open https://example.com.'
    );
  });

  it('redacts scheme-less www hosts and keeps only the host', () => {
    expect(redactText('go to www.example.com/reset?token=SYNTHETIC-TOKEN')).toBe(
      'go to https://www.example.com'
    );
  });

  it('does not treat ordinary words that start with www as URLs', () => {
    const text = 'wwwx and the www value, nothing else';
    expect(redactText(text)).toBe(text);
  });
});

describe('credential redaction in text', () => {
  it('redacts a Bearer token and the word Bearer with it', () => {
    expect(redactText('Authorization Bearer SYNTHETIC-TOKEN-123')).toBe(REDACTED_CREDENTIAL);
  });

  it('replaces the whole Authorization header with the credential marker', () => {
    expect(redactText('Authorization: Bearer example-token-123')).toBe(REDACTED_CREDENTIAL);
  });

  it('removes the Bearer word in any letter case', () => {
    expect(redactText('bearer example-token-123')).toBe(REDACTED_CREDENTIAL);
    expect(redactText('BEARER example-token-123')).toBe(REDACTED_CREDENTIAL);
  });

  it('does not redact the word Bearer when no token follows it', () => {
    expect(redactText('token type Bearer.')).toBe('token type Bearer.');
  });

  it('redacts an apiKey value inside a serialized object', () => {
    const text = JSON.stringify({ apiKey: 'SYNTHETIC-TOKEN-KEY', baseUrl: 'http://localhost:11434' });
    const out = redactText(text);
    expect(out).toContain(`"apiKey":"${REDACTED_CREDENTIAL}"`);
    expect(out).not.toContain('SYNTHETIC-TOKEN-KEY');
  });

  it('redacts an API key assignment in a query-like string and keeps the next pair', () => {
    expect(redactText('virusTotalApiKey=SYNTHETIC-TOKEN-VT&x=1')).toBe(
      `virusTotalApiKey=${REDACTED_CREDENTIAL}&x=1`
    );
  });

  it('keeps a sentence that mentions an API key field without a value', () => {
    const text = 'the apiKey field is empty';
    expect(redactText(text)).toBe(text);
  });
});

describe('stored error bounds', () => {
  it('bounds a long error to MAX_STORED_ERROR_LENGTH and keeps a short one', () => {
    const long = stripLegacyContent({ error: 'x'.repeat(MAX_STORED_ERROR_LENGTH + 50) });
    expect(long.error).toHaveLength(MAX_STORED_ERROR_LENGTH);
    expect(long.error?.endsWith('...')).toBe(true);
    expect(stripLegacyContent({ error: 'short' }).error).toBe('short');
  });

  it('redacts a URL token in an echoed server body before bounding it', () => {
    const body = `<html>${TOKEN_URL} ${'y'.repeat(400)}</html>`;
    const out = stripLegacyContent({ error: `Ollama returned HTTP 500: ${body}` });
    expect(out.error).not.toContain('SYNTHETIC-TOKEN');
    expect(out.error?.length).toBeLessThanOrEqual(MAX_STORED_ERROR_LENGTH);
  });
});

describe('describeModelValue', () => {
  it('returns a short plain value unchanged', () => {
    expect(describeModelValue('high')).toBe('high');
  });

  it('redacts an email address inside a model value', () => {
    expect(describeModelValue('mail carol@example.com')).toBe(`mail ${REDACTED_EMAIL}`);
  });

  it('reduces a URL token to scheme and host', () => {
    expect(describeModelValue(TOKEN_URL)).toBe('https://example.com');
  });

  it('bounds a long model value to MAX_MODEL_VALUE_LENGTH', () => {
    expect(describeModelValue('z'.repeat(200))).toHaveLength(MAX_MODEL_VALUE_LENGTH);
  });

  it('accepts non-string input without throwing', () => {
    expect(describeModelValue(undefined)).toBe('undefined');
    expect(describeModelValue(null)).toBe('null');
    expect(describeModelValue(7)).toBe('7');
  });
});
