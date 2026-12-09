import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../support/browser-stub';
import { historyRepo } from '../../src/infrastructure/ollama/ollama-history';
import { securityVerdictHistoryRepo } from '../../src/infrastructure/ollama/security-verdict-history';
import { MAX_STORED_ERROR_LENGTH, REDACTED_EMAIL } from '../../src/shared/redaction';
import {
  SYNTHETIC_SECRET_MARKERS,
  legacyClassificationRecord,
  legacySecurityRecord,
  syntheticEmail,
} from '../fixtures/synthetic-email';

const HISTORY_KEY = 'ollama_classification_history';
const SECURITY_KEY = 'security_verdict_history';

const SYNTHETIC_PROMPT = 'SYNTHETIC-PROMPT-BODY leaked prompt';
const SYNTHETIC_RESPONSE = 'SYNTHETIC-RAW-RESPONSE leaked output';
const SYNTHETIC_TOKEN_URL = 'https://example.com/login?session=SYNTHETIC-TOKEN#step';

let stub: BrowserStub;
let setCalls: number;

async function storedValue(key: string): Promise<unknown> {
  const result = await browser.storage.local.get(key);
  return result[key];
}

function countHistoryWrites(stubRef: BrowserStub): void {
  const originalSet = stubRef.storage.local.set;
  stubRef.storage.local.set = async (items) => {
    if (Object.keys(items).some((key) => key === HISTORY_KEY || key === SECURITY_KEY)) {
      setCalls++;
    }
    return originalSet(items);
  };
}

beforeEach(() => {
  stub = installBrowserStub();
  setCalls = 0;
  countHistoryWrites(stub);
});

afterEach(() => {
  removeBrowserStub();
});

describe('classification history migration', () => {
  it('strips raw prompt and response from legacy records on read', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: [legacyClassificationRecord] });

    const entries = await historyRepo.getAll();

    expect(entries).toHaveLength(1);
    expect(entries[0]).not.toHaveProperty('raw');
    expect(JSON.stringify(entries)).not.toContain(SYNTHETIC_PROMPT);
    expect(JSON.stringify(entries)).not.toContain(SYNTHETIC_RESPONSE);
  });

  it('writes the migrated records back to storage.local', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: [legacyClassificationRecord] });

    await historyRepo.getAll();

    const stored = JSON.stringify(await storedValue(HISTORY_KEY));
    for (const marker of SYNTHETIC_SECRET_MARKERS) {
      expect(stored).not.toContain(marker);
    }
  });

  it('writes back only once, then reads without further writes', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: [legacyClassificationRecord] });
    setCalls = 0;

    await historyRepo.getAll();
    expect(setCalls).toBe(1);

    await historyRepo.getAll();
    await historyRepo.count();
    expect(setCalls).toBe(1);
  });

  it('redacts URL tokens and emails in migrated free text', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: [legacyClassificationRecord] });

    const [entry] = await historyRepo.getAll();

    expect(entry.summary).toBe(
      `Synthetic summary forwarded to ${REDACTED_EMAIL} via https://example.com`
    );
  });

  it('keeps the subject and sender that the popup displays', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: [legacyClassificationRecord] });

    const [entry] = await historyRepo.getAll();

    expect(entry.emailSubject).toBe(syntheticEmail.subject);
    expect(entry.emailFrom).toBe(legacyClassificationRecord.emailFrom);
  });

  it('does not write when every stored record is already clean', async () => {
    const clean = { id: 'clean-1', timestamp: '2026-01-02T00:00:00.000Z', model: 'm', emailSubject: 'S', emailFrom: 'F', success: false, error: 'Ollama offline' };
    await browser.storage.local.set({ [HISTORY_KEY]: [clean] });
    setCalls = 0;

    const entries = await historyRepo.getAll();

    expect(entries).toEqual([clean]);
    expect(setCalls).toBe(0);
  });

  it('skips an organizational history update when authorization changes during its read', async () => {
    const clean = {
      id: 'clean-update-1',
      timestamp: '2026-01-02T00:00:00.000Z',
      model: 'm',
      emailSubject: 'S',
      emailFrom: 'F',
      success: true,
      suggestedAction: 'ignore',
    };
    await browser.storage.local.set({ [HISTORY_KEY]: [clean] });
    setCalls = 0;
    let releaseRead!: (value: Record<string, unknown>) => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });
    const heldRead = new Promise<Record<string, unknown>>((resolve) => { releaseRead = resolve; });
    const originalGet = stub.storage.local.get.bind(stub.storage.local);
    stub.storage.local.get = (keys) => {
      if (keys === HISTORY_KEY) {
        readStarted();
        return heldRead;
      }
      return originalGet(keys);
    };
    let authorized = true;

    const update = historyRepo.update(clean.id, { suggestedAction: 'review' }, () => authorized);
    await started;
    authorized = false;
    releaseRead({ [HISTORY_KEY]: [clean] });
    await update;
    stub.storage.local.get = originalGet;

    expect(setCalls).toBe(0);
    expect(await storedValue(HISTORY_KEY)).toEqual([clean]);
  });

  it('returns an empty list and does not write when storage holds a non-array value', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: { corrupt: true } });
    setCalls = 0;

    await expect(historyRepo.getAll()).resolves.toEqual([]);
    expect(setCalls).toBe(0);
  });

  it('returns an empty list for a corrupt string value', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: 'corrupt' });
    await expect(historyRepo.getAll()).resolves.toEqual([]);
  });

  it('drops malformed entries and keeps the valid legacy one, sanitized', async () => {
    await browser.storage.local.set({
      [HISTORY_KEY]: [null, 'junk', legacyClassificationRecord],
    });

    const entries = await historyRepo.getAll();

    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe(legacyClassificationRecord.id);
    expect(entries[0]).not.toHaveProperty('raw');
    expect(await storedValue(HISTORY_KEY)).toHaveLength(1);
  });

  it('still returns the migrated entries when the write-back fails', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: [legacyClassificationRecord] });
    stub.storage.local.set = async () => {
      throw new Error('simulated quota failure');
    };

    const entries = await historyRepo.getAll();

    expect(entries).toHaveLength(1);
    expect(entries[0]).not.toHaveProperty('raw');
  });
});

describe('classification history writes', () => {
  it('never persists a raw exchange passed by a caller', async () => {
    await historyRepo.add({
      model: 'synthetic-model',
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
      success: true,
      summary: 'Reply to carol@example.com',
      raw: { prompt: SYNTHETIC_PROMPT, response: SYNTHETIC_RESPONSE },
    } as never);

    const stored = JSON.stringify(await storedValue(HISTORY_KEY));
    expect(stored).not.toContain('SYNTHETIC-PROMPT-BODY');
    expect(stored).not.toContain('SYNTHETIC-RAW-RESPONSE');
    expect(stored).not.toContain('carol@example.com');
    expect(stored).toContain(REDACTED_EMAIL);
  });

  it('keeps the subject when adding an entry', async () => {
    await historyRepo.add({
      model: 'synthetic-model',
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
      success: false,
      error: 'Ollama offline',
    });

    const [entry] = await historyRepo.getAll();
    expect(entry.emailSubject).toBe(syntheticEmail.subject);
    expect(entry.error).toBe('Ollama offline');
  });

  it('strips raw content and redacts URL tokens when updating an entry', async () => {
    const id = await historyRepo.add({
      model: 'synthetic-model',
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
      success: true,
      summary: 'initial',
    });

    await historyRepo.update(id, {
      error: `retry failed at ${SYNTHETIC_TOKEN_URL}`,
      raw: { prompt: SYNTHETIC_PROMPT, response: SYNTHETIC_RESPONSE },
    } as never);

    const stored = JSON.stringify(await storedValue(HISTORY_KEY));
    expect(stored).not.toContain('SYNTHETIC-PROMPT-BODY');
    expect(stored).not.toContain('SYNTHETIC-RAW-RESPONSE');
    expect(stored).not.toContain('SYNTHETIC-TOKEN');
    expect(stored).toContain('https://example.com');
  });

  it('returns an empty id and does not throw when storage rejects the write', async () => {
    stub.storage.local.set = async () => {
      throw new Error('simulated failure');
    };

    await expect(
      historyRepo.add({
        model: 'm',
        emailSubject: 'S',
        emailFrom: 'F',
        success: false,
      })
    ).resolves.toBe('');
  });

  it('exposes read failures when deleting a group history entry', async () => {
    stub.storage.local.get = async () => { throw new Error('synthetic read failure'); };

    await expect(historyRepo.deleteResult('entry-1')).resolves.toEqual({
      success: false,
      error: 'storage_read_failed',
    });
  });

  it('does not treat a corrupt history value as an already deleted entry', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: 'corrupt-history-value' });

    await expect(historyRepo.deleteResult('entry-1')).resolves.toEqual({
      success: false,
      error: 'storage_invalid',
    });
    expect(await storedValue(HISTORY_KEY)).toBe('corrupt-history-value');
  });

  it('does not overwrite a corrupt history value when adding a record', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: 'corrupt-history-value' });

    await expect(historyRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Synthetic subject',
      emailFrom: 'sender@example.invalid',
      success: true,
    })).resolves.toBe('');
    expect(await storedValue(HISTORY_KEY)).toBe('corrupt-history-value');
  });

  it('does not confirm deletion when persistence fails', async () => {
    await browser.storage.local.set({ [HISTORY_KEY]: [{ id: 'entry-1', timestamp: 't' }] });
    stub.storage.local.set = async () => { throw new Error('synthetic write failure'); };

    await expect(historyRepo.deleteResult('entry-1')).resolves.toEqual({
      success: false,
      error: 'storage_write_failed',
    });
    expect(await storedValue(HISTORY_KEY)).toEqual([{ id: 'entry-1', timestamp: 't' }]);
  });

  it.each(['add-first', 'delete-first'] as const)(
    'serializes %s with a concurrent history mutation without losing either result',
    async (order) => {
      await browser.storage.local.set({
        [HISTORY_KEY]: [{ id: 'entry-1', timestamp: '2026-12-08T10:00:00.000Z' }],
      });
      const originalGet = stub.storage.local.get.bind(stub.storage.local);
      let signalRead!: () => void;
      let releaseRead!: () => void;
      let holdFirstRead = true;
      const readStarted = new Promise<void>((resolve) => { signalRead = resolve; });
      const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
      stub.storage.local.get = async (keys) => {
        if (keys === HISTORY_KEY && holdFirstRead) {
          holdFirstRead = false;
          signalRead();
          await readGate;
        }
        return originalGet(keys);
      };

      const add = () => historyRepo.add({
        model: 'synthetic-model',
        emailSubject: 'Synthetic subject',
        emailFrom: 'sender@example.invalid',
        success: true,
      });
      const remove = () => historyRepo.deleteResult('entry-1');
      const first = order === 'add-first' ? add() : remove();
      await readStarted;
      const second = order === 'add-first' ? remove() : add();
      releaseRead();
      stub.storage.local.get = originalGet;

      const [firstResult, secondResult] = await Promise.all([first, second]);
      expect(firstResult).not.toEqual('');
      if (order === 'add-first') {
        expect(secondResult).toEqual({ success: true, value: undefined });
      } else {
        expect(firstResult).toEqual({ success: true, value: undefined });
        expect(secondResult).not.toEqual('');
      }
      expect(await storedValue(HISTORY_KEY)).toMatchObject([
        { emailSubject: 'Synthetic subject', success: true },
      ]);
    }
  );
});

describe('error bounds and credentials in history records', () => {
  it('bounds a legacy error that echoed a server body, and redacts it, on read', async () => {
    const legacy = {
      ...legacyClassificationRecord,
      error: `Ollama returned HTTP 500: ${SYNTHETIC_TOKEN_URL} ${'w'.repeat(500)}`,
    };
    await browser.storage.local.set({ [HISTORY_KEY]: [legacy] });

    const [entry] = await historyRepo.getAll();
    expect(entry.error).toBeDefined();
    expect(entry.error!.length).toBeLessThanOrEqual(MAX_STORED_ERROR_LENGTH);
    expect(entry.error).not.toContain('SYNTHETIC-TOKEN');

    const stored = JSON.stringify(await storedValue(HISTORY_KEY));
    expect(stored).not.toContain('SYNTHETIC-TOKEN');
  });

  it('redacts an API key echoed in an error passed to add', async () => {
    await historyRepo.add({
      model: 'synthetic-model',
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
      success: false,
      error: 'HTTP 401 with apiKey=SYNTHETIC-TOKEN-KEY',
    });

    const stored = JSON.stringify(await storedValue(HISTORY_KEY));
    expect(stored).not.toContain('SYNTHETIC-TOKEN-KEY');
    expect(stored).toContain('apiKey=[redacted-credential]');
  });

  it('bounds an over-long error passed to the security verdict history', async () => {
    await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
      messageId: 1,
      success: false,
      error: 'z'.repeat(600),
    });

    const [entry] = await securityVerdictHistoryRepo.getAll();
    expect(entry.error!.length).toBeLessThanOrEqual(MAX_STORED_ERROR_LENGTH);
    expect(entry.error!.endsWith('...')).toBe(true);
  });

  it('keeps a short clean error unchanged in the security verdict history', async () => {
    await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
      messageId: 1,
      success: false,
      error: 'Ollama offline',
    });

    const [entry] = await securityVerdictHistoryRepo.getAll();
    expect(entry.error).toBe('Ollama offline');
  });
});

describe('security verdict history migration', () => {
  it('abandons a complement history write when authorization changes during its read', async () => {
    let releaseRead!: (value: Record<string, unknown>) => void;
    let readStarted!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });
    const heldRead = new Promise<Record<string, unknown>>((resolve) => { releaseRead = resolve; });
    const originalGet = stub.storage.local.get.bind(stub.storage.local);
    stub.storage.local.get = (keys) => {
      if (keys === SECURITY_KEY) {
        readStarted();
        return heldRead;
      }
      return originalGet(keys);
    };
    let authorized = true;

    const append = securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Synthetic subject',
      emailFrom: 'sender@example.org',
      success: true,
      aiAudit: { outcome: 'applied', code: 'applied', attempts: 1 },
    }, () => authorized);
    await started;
    authorized = false;
    releaseRead({ [SECURITY_KEY]: [] });

    await expect(append).resolves.toBe('');
    stub.storage.local.get = originalGet;
    expect(setCalls).toBe(0);
    expect(await storedValue(SECURITY_KEY)).toBeUndefined();
  });

  it('exposes read failures without confusing them with an empty history', async () => {
    const originalGet = stub.storage.local.get.bind(stub.storage.local);
    stub.storage.local.get = async () => { throw new Error('synthetic read failure'); };

    await expect(securityVerdictHistoryRepo.getAllResult()).resolves.toEqual({
      success: false,
      error: 'storage_read_failed',
    });
    await expect(securityVerdictHistoryRepo.getAll()).resolves.toEqual([]);

    stub.storage.local.get = originalGet;
  });

  it('exposes a previous-verdict lookup failure instead of reporting no predecessor', async () => {
    stub.storage.local.get = async () => { throw new Error('synthetic read failure'); };

    await expect(securityVerdictHistoryRepo.findLatestForMessageResult(42)).resolves.toEqual({
      success: false,
      error: 'storage_read_failed',
    });
  });

  it('rejects a manual verdict append when its predecessor was deleted after lookup', async () => {
    const previousId = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Synthetic predecessor',
      emailFrom: 'sender@example.invalid',
      messageId: 42,
      success: true,
      classification: 'suspicious',
    });
    const previous = await securityVerdictHistoryRepo.findLatestForMessageResult(42);
    expect(previous).toMatchObject({ success: true, value: { id: previousId } });
    await securityVerdictHistoryRepo.clear();

    const newId = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Synthetic reanalysis',
      emailFrom: 'sender@example.invalid',
      messageId: 42,
      trigger: 'manual',
      reanalysisOf: previousId,
      success: true,
      classification: 'spam',
    });

    expect(newId).toBe('');
    expect(await securityVerdictHistoryRepo.getAll()).toEqual([]);
  });

  it.each([
    ['object', { version: 2, entries: [] }],
    ['string', 'corrupt-history-root'],
    ['null', null],
  ])('fails closed and preserves a present non-array %s root without overwriting', async (_label, corruptRoot) => {
    await stub.storage.local.set({ [SECURITY_KEY]: corruptRoot });
    const setSpy = vi.spyOn(stub.storage.local, 'set');
    const removeSpy = vi.spyOn(stub.storage.local, 'remove');

    expect(await securityVerdictHistoryRepo.getAllResult()).toEqual({
      success: false,
      error: 'storage_invalid',
    });
    expect(await securityVerdictHistoryRepo.findLatestForMessageIdentityResult({
      headerMessageId: '<msg-1@example.invalid>',
      accountId: 'account-1',
    })).toEqual({
      success: false,
      error: 'storage_invalid',
    });
    expect(await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Should not overwrite',
      emailFrom: 'a@example.invalid',
      messageId: 1,
      headerMessageId: '<msg-1@example.invalid>',
      accountId: 'account-1',
      success: true,
      classification: 'spam',
    })).toBe('');
    expect(await securityVerdictHistoryRepo.deleteManyResult(['v-1'])).toEqual({
      success: false,
      error: 'storage_write_failed',
    });

    expect(setSpy.mock.calls.some(([items]) => Object.hasOwn(items, SECURITY_KEY))).toBe(false);
    expect(removeSpy).not.toHaveBeenCalled();
    const raw = await stub.storage.local.get(SECURITY_KEY);
    expect(raw[SECURITY_KEY]).toEqual(corruptRoot);
  });

  it('tracks lineage by stable headerMessageId + accountId across numeric messageId changes and ignores reused numeric IDs or legacy entries', async () => {
    const firstId = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Original',
      emailFrom: 'a@example.invalid',
      messageId: 101,
      headerMessageId: '<stable-1@example.invalid>',
      accountId: 'account-a',
      success: true,
      classification: 'suspicious',
    });
    await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Legacy without headerMessageId',
      emailFrom: 'legacy@example.invalid',
      messageId: 202,
      success: true,
      classification: 'spam',
    });
    await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Other account same header',
      emailFrom: 'other@example.invalid',
      messageId: 303,
      headerMessageId: '<shared-header@example.invalid>',
      accountId: 'account-b',
      success: true,
      classification: 'probably_safe',
    });
    await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Account A same header',
      emailFrom: 'a@example.invalid',
      messageId: 304,
      headerMessageId: '<shared-header@example.invalid>',
      accountId: 'account-a',
      success: true,
      classification: 'spam',
    });

    // Same stable identity with a new numeric messageId after reindex/restart.
    const foundAfterReindex = await securityVerdictHistoryRepo.findLatestForMessageIdentityResult({
      headerMessageId: '<stable-1@example.invalid>',
      accountId: 'account-a',
    });
    expect(foundAfterReindex).toMatchObject({ success: true, value: { id: firstId } });

    const manualId = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Manual reanalysis',
      emailFrom: 'a@example.invalid',
      messageId: 999,
      headerMessageId: '<stable-1@example.invalid>',
      accountId: 'account-a',
      trigger: 'manual',
      reanalysisOf: firstId,
      success: true,
      classification: 'spam',
    });
    expect(manualId).not.toBe('');

    // Reused numeric ID 101 for a different message does not match.
    const unrelated = await securityVerdictHistoryRepo.findLatestForMessageIdentityResult({
      headerMessageId: '<different@example.invalid>',
      accountId: 'account-a',
    });
    expect(unrelated).toEqual({ success: true, value: null });

    // Legacy entry with numeric messageId 202 but no headerMessageId is not inferred.
    const legacyLookup = await securityVerdictHistoryRepo.findLatestForMessageIdentityResult({
      headerMessageId: '<legacy-new@example.invalid>',
      accountId: 'account-a',
    });
    expect(legacyLookup).toEqual({ success: true, value: null });

    // Ambiguous headerMessageId without accountId returns null even with a single candidate.
    const withoutAccount = await securityVerdictHistoryRepo.findLatestForMessageIdentityResult({
      headerMessageId: '<stable-1@example.invalid>',
    });
    expect(withoutAccount).toEqual({ success: true, value: null });

    // Ambiguous headerMessageId across accounts without accountId returns null.
    const ambiguous = await securityVerdictHistoryRepo.findLatestForMessageIdentityResult({
      headerMessageId: '<shared-header@example.invalid>',
    });
    expect(ambiguous).toEqual({ success: true, value: null });
  });

  it('deletes a history group in one write and preserves all entries if the write fails', async () => {
    const firstId = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model', emailSubject: 'First synthetic', emailFrom: 'a@example.invalid',
      messageId: 1, success: true, classification: 'spam',
    });
    const secondId = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model', emailSubject: 'Second synthetic', emailFrom: 'b@example.invalid',
      messageId: 2, success: true, classification: 'suspicious',
    });
    const originalSet = stub.storage.local.set.bind(stub.storage.local);
    stub.storage.local.set = async (items) => {
      if (Object.hasOwn(items, SECURITY_KEY)) throw new Error('synthetic group delete failure');
      await originalSet(items);
    };

    expect(await securityVerdictHistoryRepo.deleteManyResult([firstId, secondId])).toEqual({
      success: false,
      error: 'storage_write_failed',
    });
    stub.storage.local.set = originalSet;
    expect((await securityVerdictHistoryRepo.getAll()).map((entry) => entry.id).sort()).toEqual(
      [firstId, secondId].sort()
    );

    let groupWrites = 0;
    stub.storage.local.set = async (items) => {
      if (Object.hasOwn(items, SECURITY_KEY)) groupWrites++;
      await originalSet(items);
    };
    expect(await securityVerdictHistoryRepo.deleteManyResult([firstId])).toEqual({ success: true, value: undefined });
    stub.storage.local.set = originalSet;
    expect(groupWrites).toBe(1);
    expect((await securityVerdictHistoryRepo.getAll()).map((entry) => entry.id)).toEqual([secondId]);
  });

  it('strips raw prompt and response from legacy security records on read', async () => {
    await browser.storage.local.set({ [SECURITY_KEY]: [legacySecurityRecord] });

    const entries = await securityVerdictHistoryRepo.getAll();

    expect(entries).toHaveLength(1);
    expect(entries[0]).not.toHaveProperty('raw');
    expect(JSON.stringify(entries)).not.toContain('SYNTHETIC-PROMPT-BODY');
    expect(JSON.stringify(entries)).not.toContain('SYNTHETIC-RAW-RESPONSE');
  });

  it('reduces threat-intel URL targets to scheme and host and redacts summaries', async () => {
    await browser.storage.local.set({ [SECURITY_KEY]: [legacySecurityRecord] });

    const [entry] = await securityVerdictHistoryRepo.getAll();
    const findings = entry.threatIntel?.findings ?? [];

    expect(findings[0].target).toBe('https://example.com');
    expect(findings[0].summary).toBe('Erro: lookup failed for https://example.com');
    expect(findings[1].target).toBe('example.com');
    expect(entry.reasons).toEqual(['Link leads to https://example.com']);
  });

  it('writes migrated security records back once and leaves no tokens in storage', async () => {
    await browser.storage.local.set({ [SECURITY_KEY]: [legacySecurityRecord] });
    setCalls = 0;

    await securityVerdictHistoryRepo.getAll();
    await securityVerdictHistoryRepo.getAll();

    expect(setCalls).toBe(1);
    const stored = JSON.stringify(await storedValue(SECURITY_KEY));
    for (const marker of SYNTHETIC_SECRET_MARKERS) {
      expect(stored).not.toContain(marker);
    }
  });

  it('drops corrupt entries from security storage', async () => {
    await browser.storage.local.set({ [SECURITY_KEY]: [42, legacySecurityRecord] });

    const entries = await securityVerdictHistoryRepo.getAll();

    expect(entries).toHaveLength(1);
    expect(entries[0].id).toBe(legacySecurityRecord.id);
  });

  it('never persists a raw exchange passed to add', async () => {
    await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
      messageId: 7,
      success: true,
      classification: 'safe',
      riskScore: 5,
      confidence: 'high',
      summary: 'Nothing to see',
      reasons: [`visit ${SYNTHETIC_TOKEN_URL}`],
      raw: { prompt: SYNTHETIC_PROMPT, response: SYNTHETIC_RESPONSE },
    } as never);

    const stored = JSON.stringify(await storedValue(SECURITY_KEY));
    expect(stored).not.toContain('SYNTHETIC-PROMPT-BODY');
    expect(stored).not.toContain('SYNTHETIC-RAW-RESPONSE');
    expect(stored).not.toContain('SYNTHETIC-TOKEN');
    expect(stored).toContain('https://example.com');
  });

  it('redacts threat-intel targets attached later through update', async () => {
    const id = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: syntheticEmail.subject,
      emailFrom: syntheticEmail.from,
      messageId: 8,
      success: true,
      classification: 'safe',
      riskScore: 5,
      confidence: 'high',
      summary: 'ok',
      reasons: [],
    });

    await securityVerdictHistoryRepo.update(id, {
      threatIntel: {
        checkedAt: '2026-01-03T00:00:00.000Z',
        findings: [
          {
            provider: 'urlscan',
            target: SYNTHETIC_TOKEN_URL,
            targetType: 'url',
            found: false,
            summary: 'Erro: none',
          },
        ],
      },
    });

    const [entry] = await securityVerdictHistoryRepo.getAll();
    expect(entry.threatIntel?.findings[0].target).toBe('https://example.com');
    expect(JSON.stringify(await storedValue(SECURITY_KEY))).not.toContain('SYNTHETIC-TOKEN');
  });

  it('keeps security entries readable when the migration write fails', async () => {
    await browser.storage.local.set({ [SECURITY_KEY]: [legacySecurityRecord] });
    stub.storage.local.set = async () => {
      throw new Error('simulated quota failure');
    };

    const entries = await securityVerdictHistoryRepo.getAll();
    expect(entries).toHaveLength(1);
    expect(entries[0]).not.toHaveProperty('raw');
  });
});

describe('security history: entries without signal fields', () => {
  it('reads an entry saved before signals and authentication failure were recorded', async () => {
    await browser.storage.local.set({ [SECURITY_KEY]: [legacySecurityRecord] });

    const entries = await securityVerdictHistoryRepo.getAll();

    expect(entries).toHaveLength(1);
    expect(entries[0].signals).toBeUndefined();
    expect(entries[0].authenticationFailure).toBeUndefined();
  });

  it('keeps signals and authentication failure through add and update', async () => {
    const id = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Synthetic',
      emailFrom: 'alice@example.com',
      success: true,
      signals: [{ code: 'link_shortener', category: 'link', severity: 'medium' }],
      authenticationFailure: 'not_detected',
    });
    await securityVerdictHistoryRepo.update(id, { summary: 'ok' });

    const [entry] = await securityVerdictHistoryRepo.getAll();

    expect(entry.signals).toEqual([{ code: 'link_shortener', category: 'link', severity: 'medium' }]);
    expect(entry.authenticationFailure).toBe('not_detected');
  });

  it('serializes concurrent read-modify-write operations without losing history updates', async () => {
    const existingId = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Synthetic',
      emailFrom: 'alice@example.com',
      success: true,
      summary: 'before',
      reasons: [],
    });

    const [, newId] = await Promise.all([
      securityVerdictHistoryRepo.update(existingId, { summary: 'updated concurrently' }),
      securityVerdictHistoryRepo.add({
        model: 'synthetic-model',
        emailSubject: 'Another synthetic message',
        emailFrom: 'bob@example.net',
        success: true,
        summary: 'second entry',
        reasons: [],
      }),
    ]);

    const entries = await securityVerdictHistoryRepo.getAll();
    expect(newId).not.toBe('');
    expect(entries).toHaveLength(2);
    expect(entries.find((entry) => entry.id === existingId)?.summary).toBe('updated concurrently');
    expect(entries.find((entry) => entry.id === newId)?.summary).toBe('second entry');
  });
});
