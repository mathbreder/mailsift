import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearLogBuffer,
  logger,
  markLogErrorsResolved,
  readLogBuffer,
  readLogResolutions,
} from '../../src/shared/logger';
import { buildLogExport } from '../../src/shared/redaction';
import { groupKey } from '../../src/shared/log-diagnostics';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../support/browser-stub';

const SYNTHETIC_EMAIL = 'carol@example.com';
const SYNTHETIC_URL = 'https://example.com/reset/abc123?token=SYNTHETIC-TOKEN#frag';
const SYNTHETIC_BEARER = 'Authorization: Bearer SYNTHETIC-BEARER-123';
const SCRIPT_TEXT = '<script>alert("SYNTHETIC")</script>';

function flush(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

async function flushSeveral(): Promise<void> {
  for (let i = 0; i < 3; i += 1) {
    await flush();
  }
}

describe('logger components', () => {
  let stub: BrowserStub;

  beforeEach(() => {
    stub = installBrowserStub();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    removeBrowserStub();
  });

  it('writes the scoped component in brackets', async () => {
    logger.scoped('ai').warn('Retry scheduled.');
    await flushSeveral();
    const [line] = await readLogBuffer();
    expect(line).toMatch(/ WARN \[ai\] Retry scheduled\.$/);
  });

  it('falls back to unknown for an unsafe component name', async () => {
    logger.scoped('Not Safe').info('Message.');
    await flushSeveral();
    const [line] = await readLogBuffer();
    expect(line).toMatch(/ INFO \[unknown\] Message\.$/);
  });

  it('cannot forge a second log line through a newline in a message', async () => {
    logger.scoped('ai').error('first\n2026-01-01T00:00:00.000Z INFO [trust] forged');
    await flushSeveral();
    const buffer = await readLogBuffer();
    expect(buffer).toHaveLength(1);
    expect(buffer[0]).toMatch(/ ERROR \[ai\] first 2026-01-01T00:00:00\.000Z INFO \[trust\] forged$/);
  });

  it('exports a sanitized line for an email, a URL with a token and a Bearer token', async () => {
    logger.scoped('ai').error(`Failed for ${SYNTHETIC_EMAIL} at ${SYNTHETIC_URL} with ${SYNTHETIC_BEARER}`);
    await flushSeveral();
    const exported = buildLogExport(await readLogBuffer());
    expect(exported).toContain('[ai]');
    expect(exported).not.toContain(SYNTHETIC_EMAIL);
    expect(exported).not.toContain('SYNTHETIC-TOKEN');
    expect(exported).not.toContain('SYNTHETIC-BEARER-123');
    expect(exported).toContain('https://example.com');
  });

  it('keeps the ordinary message in the export', async () => {
    logger.scoped('classify').info('Classification completed successfully.');
    await flushSeveral();
    expect(buildLogExport(await readLogBuffer())).toContain(
      ' INFO [classify] Classification completed successfully.'
    );
  });
});

describe('log export invariant', () => {
  let stub: BrowserStub;

  beforeEach(() => {
    stub = installBrowserStub();
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    removeBrowserStub();
  });

  it('no exported entry carries an email, a full URL or a Bearer token, even from legacy storage', async () => {
    await stub.storage.local.set({
      debug_log_buffer: [
        `2026-01-01T00:00:00.000Z ERROR legacy ${SYNTHETIC_URL}`,
        `2026-01-01T00:00:01.000Z WARN legacy ${SYNTHETIC_EMAIL}`,
        `2026-01-01T00:00:02.000Z ERROR legacy ${SYNTHETIC_BEARER}`,
      ],
    });
    logger.scoped('ai').error(`Mixed ${SYNTHETIC_URL} ${SYNTHETIC_EMAIL} ${SYNTHETIC_BEARER}`);
    await flushSeveral();

    const exported = buildLogExport(await readLogBuffer());
    const lines = exported.split('\n').filter((line) => line !== '');
    expect(lines.length).toBeGreaterThanOrEqual(4);
    for (const line of lines) {
      expect(line).not.toMatch(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]+/);
      expect(line).not.toMatch(/https?:\/\/[^\s]*[/?#]/);
      expect(line).not.toMatch(/bearer/i);
    }
  });

  it('does not export the word Bearer in any letter case', async () => {
    const token = 'example-token-123';
    logger.scoped('ai').error(`Header Authorization: Bearer ${token} and bearer ${token} and BEARER ${token}`);
    await flushSeveral();
    const exported = buildLogExport(await readLogBuffer());
    expect(exported).not.toMatch(/bearer/i);
    expect(exported).not.toContain(token);
    expect(exported).toContain('[redacted-credential]');
  });

  it('exports markup as inert text without changing it into a URL or email', async () => {
    logger.scoped('ai').error(`Echoed body: ${SCRIPT_TEXT}`);
    await flushSeveral();
    const exported = buildLogExport(await readLogBuffer());
    expect(exported).toContain(SCRIPT_TEXT);
  });

  it('drops malformed storage entries from the export without failing', async () => {
    await stub.storage.local.set({ debug_log_buffer: ['2026-01-01T00:00:00.000Z INFO [ai] ok', 42, null] });
    const exported = buildLogExport(await readLogBuffer());
    expect(exported).toBe('2026-01-01T00:00:00.000Z INFO [ai] ok\n');
  });
});

describe('resolution marks and clearing', () => {
  let stub: BrowserStub;

  beforeEach(() => {
    stub = installBrowserStub();
  });

  afterEach(() => {
    removeBrowserStub();
  });

  it('stores a resolution per group key and reads it back', async () => {
    const key = groupKey('ai', 'boom');
    await markLogErrorsResolved([key], 1000);
    await expect(readLogResolutions()).resolves.toEqual([{ key, resolvedAt: 1000 }]);
  });

  it('replaces an earlier mark for the same key', async () => {
    const key = groupKey('ai', 'boom');
    await markLogErrorsResolved([key], 1000);
    await markLogErrorsResolved([key], 2000);
    await expect(readLogResolutions()).resolves.toEqual([{ key, resolvedAt: 2000 }]);
  });

  it('ignores an empty key list', async () => {
    await markLogErrorsResolved([], 1000);
    await expect(readLogResolutions()).resolves.toEqual([]);
  });

  it('treats corrupt stored marks as none', async () => {
    await stub.storage.local.set({ debug_log_resolutions: 'corrupt' });
    await expect(readLogResolutions()).resolves.toEqual([]);
  });

  it('clears the log buffer and resolution marks, and leaves other storage keys alone', async () => {
    await stub.storage.local.set({
      debug_log_buffer: ['2026-01-01T00:00:00.000Z INFO [ai] ok'],
      debug_log_resolutions: [{ key: 'k', resolvedAt: 1 }],
      ai_settings: { provider: 'ollama' },
    });
    await clearLogBuffer();
    await expect(readLogBuffer()).resolves.toEqual([]);
    await expect(readLogResolutions()).resolves.toEqual([]);
    const remaining = await stub.storage.local.get('ai_settings');
    expect(remaining.ai_settings).toEqual({ provider: 'ollama' });
  });
});
