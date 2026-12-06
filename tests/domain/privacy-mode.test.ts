import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PRIVACY_MODE,
  PRIVACY_MODES,
  resolveAiPolicy,
} from '../../src/domain/privacy-mode';
import { isLoopbackEndpoint } from '../../src/domain/local-ai';

describe('privacy modes', () => {
  it('has exactly two modes and defaults to local AI for new installations', () => {
    expect([...PRIVACY_MODES]).toEqual(['offline', 'local']);
    expect(DEFAULT_PRIVACY_MODE).toBe('local');
  });

  it('only an explicit local mode allows AI', () => {
    expect(resolveAiPolicy({ privacyMode: 'local' })).toEqual({ mode: 'local', allowed: true });
    expect(resolveAiPolicy({ privacyMode: 'offline' })).toMatchObject({
      mode: 'offline',
      allowed: false,
      blockReason: 'offline_mode',
    });
  });

  it('an old external mode or consent never reopens remote AI', () => {
    for (const input of [
      { privacyMode: 'external', externalAiConsent: true },
      { privacyMode: 'external' },
      { externalAiConsent: true },
      { provider: 'ollama' },
    ]) {
      expect(resolveAiPolicy(input as never)).toMatchObject({ mode: 'offline', allowed: false });
    }
  });

  it('falls to offline for invalid values without throwing', () => {
    for (const privacyMode of ['cloud', 42, {}, '', true, null, undefined]) {
      expect(resolveAiPolicy({ privacyMode })).toMatchObject({ mode: 'offline', allowed: false });
    }
    for (const input of [null, undefined, 'x', 7, []]) {
      expect(() => resolveAiPolicy(input as never)).not.toThrow();
      expect(resolveAiPolicy(input as never).allowed).toBe(false);
    }
  });
});

describe('isLoopbackEndpoint', () => {
  it('accepts literal loopback origins', () => {
    for (const url of ['http://127.0.0.1', 'http://127.0.0.1:11434', 'http://localhost:8080', 'http://localhost:8080/']) {
      expect(isLoopbackEndpoint(url)).toBe(true);
    }
  });

  it('rejects remote, credentialed, pathful and malformed values', () => {
    for (const url of [
      'https://api.example.com',
      'http://example.com:11434',
      'https://127.0.0.1:11434',
      'http://127.0.0.1.example.com',
      'http://localhost@example.com',
      'http://127.0.0.1:11434/v1',
      'http://127.0.0.1:80',
      'http://127.0.0.1:99999',
      '',
      42,
      null,
      undefined,
    ]) {
      expect(isLoopbackEndpoint(url)).toBe(false);
    }
  });
});
