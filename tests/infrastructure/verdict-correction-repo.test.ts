import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installBrowserStub, removeBrowserStub, type BrowserStub } from '../support/browser-stub';
import { verdictCorrectionRepo } from '../../src/infrastructure/ollama/verdict-correction-repo';
import { securityVerdictHistoryRepo } from '../../src/infrastructure/ollama/security-verdict-history';

const HISTORY_KEY = 'security_verdict_history';
const CORRECTIONS_KEY = 'security_verdict_corrections';

let stub: BrowserStub;

function verdict(id: string, messageId: number, timestamp: string) {
  return {
    id,
    timestamp,
    messageId,
    model: 'synthetic-model',
    emailSubject: 'Synthetic subject',
    emailFrom: 'sender@example.invalid',
    success: true,
    classification: 'suspicious',
  };
}

async function seedVerdicts(entries: unknown[]): Promise<void> {
  await stub.storage.local.set({ [HISTORY_KEY]: entries });
}

async function storedCorrections(): Promise<unknown[]> {
  const result = await stub.storage.local.get(CORRECTIONS_KEY);
  return (result[CORRECTIONS_KEY] as unknown[] | undefined) ?? [];
}

beforeEach(() => {
  stub = installBrowserStub();
});

afterEach(() => {
  removeBrowserStub();
});

describe('verdictCorrectionRepo.record', () => {
  it('records a correction for a known verdict and keeps the original verdict unchanged', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);

    const result = await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'probably_safe' });

    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.value.changed).toBe(true);
    expect(result.value.correction).toMatchObject({
      verdictId: 'v-1',
      correctedClassification: 'probably_safe',
      source: 'user',
    });

    const history = (await stub.storage.local.get(HISTORY_KEY))[HISTORY_KEY] as Array<{ id: string; classification: string }>;
    expect(history.find((e) => e.id === 'v-1')?.classification).toBe('suspicious');
    expect(await storedCorrections()).toHaveLength(1);
  });

  it('does not write a duplicate when the same correction is recorded again', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);
    await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam' });

    const again = await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam' });

    expect(again.success).toBe(true);
    if (!again.success) return;
    expect(again.value.changed).toBe(false);
    expect(await storedCorrections()).toHaveLength(1);
  });

  it('serializes concurrent identical writes without losing or duplicating a correction', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);

    const results = await Promise.all([
      verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam', reasonCode: 'missed_threat' }),
      verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam', reasonCode: 'missed_threat' }),
    ]);

    expect(results.every((result) => result.success)).toBe(true);
    expect(results.filter((result) => result.success && result.value.changed)).toHaveLength(1);
    expect(await storedCorrections()).toHaveLength(1);
  });

  it('rejects an unknown verdict and writes nothing', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);

    const result = await verdictCorrectionRepo.record({ verdictId: 'v-404', classification: 'spam' });

    expect(result).toEqual({ success: false, error: 'unknown_verdict' });
    expect(await storedCorrections()).toEqual([]);
  });

  it('rejects malformed input and a classification outside the allowed list', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);

    expect(await verdictCorrectionRepo.record(null)).toEqual({ success: false, error: 'not_an_object' });
    expect(await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'trusted_forever' })).toEqual({
      success: false,
      error: 'invalid_classification',
    });
    expect(await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam', reasonCode: 'free text' })).toEqual({
      success: false,
      error: 'invalid_reason',
    });
    expect(await storedCorrections()).toEqual([]);
  });

  it('leaves no partial state when the write fails', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);
    await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam' });
    const before = await storedCorrections();

    const originalSet = stub.storage.local.set;
    stub.storage.local.set = async (items) => {
      if (Object.prototype.hasOwnProperty.call(items, CORRECTIONS_KEY)) {
        throw new Error('synthetic write failure');
      }
      return originalSet(items);
    };

    const result = await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'trusted' });

    expect(result).toEqual({ success: false, error: 'storage_write_failed' });
    expect(await storedCorrections()).toEqual(before);
  });

  it('keeps stored items it does not recognize when appending a correction', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);
    const foreign = { id: 'legacy-x', verdictId: 'v-1', correctedClassification: 'not-a-class', source: 'user' };
    await stub.storage.local.set({ [CORRECTIONS_KEY]: [foreign] });

    const result = await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam' });

    expect(result.success).toBe(true);
    const stored = await storedCorrections();
    expect(stored).toHaveLength(2);
    expect(stored[0]).toEqual(foreign);
  });
});

describe('verdictCorrectionRepo.list', () => {
  it('returns only well-formed corrections', async () => {
    await stub.storage.local.set({
      [CORRECTIONS_KEY]: [
        { id: 'ok', verdictId: 'v-1', correctedClassification: 'spam', correctedAt: 't', source: 'user' },
        { id: 'bad', verdictId: 'v-1', correctedClassification: 'nope', correctedAt: 't', source: 'user' },
        'not an object',
      ],
    });

    const list = await verdictCorrectionRepo.list();

    expect(list.map((c) => c.id)).toEqual(['ok']);
  });

  it('distinguishes a storage read failure from an empty correction list', async () => {
    stub.storage.local.get = async () => { throw new Error('synthetic read failure'); };

    expect(await verdictCorrectionRepo.listResult()).toEqual({
      success: false,
      error: 'storage_read_failed',
    });
    expect(await verdictCorrectionRepo.list()).toEqual([]);
  });

  it('does not misreport a history read failure as an unknown verdict', async () => {
    stub.storage.local.get = async () => { throw new Error('synthetic history read failure'); };

    expect(await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam' })).toEqual({
      success: false,
      error: 'storage_read_failed',
    });
  });

  it('serializes correction persistence with a concurrent history clear', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);
    const originalGet = stub.storage.local.get.bind(stub.storage.local);
    let signalRead!: () => void;
    let releaseRead!: () => void;
    const readStarted = new Promise<void>((resolve) => { signalRead = resolve; });
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    stub.storage.local.get = async (keys) => {
      if (keys === CORRECTIONS_KEY) {
        signalRead();
        await readGate;
      }
      return originalGet(keys);
    };

    const recording = verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam' });
    await readStarted;
    const clearingHistory = securityVerdictHistoryRepo.clear();
    let clearFinished = false;
    void clearingHistory.then(() => { clearFinished = true; });
    await Promise.resolve();
    expect(clearFinished).toBe(false);

    releaseRead();
    stub.storage.local.get = originalGet;
    expect((await recording).success).toBe(true);
    expect((await clearingHistory).success).toBe(true);
    expect((await verdictCorrectionRepo.clearAll()).success).toBe(true);
    expect(await storedCorrections()).toEqual([]);
    expect(await securityVerdictHistoryRepo.getAll()).toEqual([]);
  });

  it('removes corrections only for verdicts deleted from the history group', async () => {
    await stub.storage.local.set({
      [CORRECTIONS_KEY]: [
        { id: 'c-1', verdictId: 'v-1', correctedClassification: 'spam', correctedAt: 't', source: 'user' },
        { id: 'c-2', verdictId: 'v-2', correctedClassification: 'suspicious', correctedAt: 't', source: 'user' },
        { legacy: true },
      ],
    });

    expect(await verdictCorrectionRepo.deleteForVerdicts(['v-1'])).toEqual({ success: true, value: undefined });
    expect(await storedCorrections()).toEqual([
      { id: 'c-2', verdictId: 'v-2', correctedClassification: 'suspicious', correctedAt: 't', source: 'user' },
      { legacy: true },
    ]);
  });

  it('returns an empty list when the storage key is absent and allows normal creation', async () => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);

    expect(await verdictCorrectionRepo.listResult()).toEqual({ success: true, value: [] });
    const created = await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam' });
    expect(created.success).toBe(true);
    expect(await storedCorrections()).toHaveLength(1);
  });

  it.each([
    ['object', { version: 2, items: [] }],
    ['string', 'corrupt-correction-payload'],
    ['null', null],
  ])('refuses to overwrite or clear a present non-array %s root', async (_label, corruptRoot) => {
    await seedVerdicts([verdict('v-1', 10, '2026-12-07T10:00:00.000Z')]);
    await stub.storage.local.set({ [CORRECTIONS_KEY]: corruptRoot });

    const setSpy = vi.spyOn(stub.storage.local, 'set');
    const removeSpy = vi.spyOn(stub.storage.local, 'remove');

    expect(await verdictCorrectionRepo.listResult()).toEqual({
      success: false,
      error: 'storage_invalid',
    });
    expect(await verdictCorrectionRepo.record({ verdictId: 'v-1', classification: 'spam' })).toEqual({
      success: false,
      error: 'storage_invalid',
    });
    expect(await verdictCorrectionRepo.deleteForVerdicts(['v-1'])).toEqual({
      success: false,
      error: 'storage_invalid',
    });

    expect(setSpy).not.toHaveBeenCalled();
    expect(removeSpy).not.toHaveBeenCalled();
    const rawAfter = await stub.storage.local.get(CORRECTIONS_KEY);
    expect(rawAfter[CORRECTIONS_KEY]).toEqual(corruptRoot);
  });
});

describe('reanalysis provenance', () => {
  it('links a manual reanalysis to the previous verdict and keeps that verdict', async () => {
    await seedVerdicts([verdict('old', 42, '2026-12-07T09:00:00.000Z')]);

    const previous = await securityVerdictHistoryRepo.findLatestForMessage(42);
    expect(previous?.id).toBe('old');

    const newId = await securityVerdictHistoryRepo.add({
      model: 'synthetic-model',
      emailSubject: 'Synthetic subject',
      emailFrom: 'sender@example.invalid',
      messageId: 42,
      success: true,
      classification: 'probably_safe',
      trigger: 'manual',
      reanalysisOf: previous?.id,
    });

    const all = await securityVerdictHistoryRepo.getAll();
    const created = all.find((e) => e.id === newId);
    expect(created).toMatchObject({ trigger: 'manual', reanalysisOf: 'old' });
    expect(all.find((e) => e.id === 'old')?.classification).toBe('suspicious');
  });

  it('returns null when a message has no earlier verdict', async () => {
    await seedVerdicts([verdict('other', 7, '2026-12-07T09:00:00.000Z')]);

    expect(await securityVerdictHistoryRepo.findLatestForMessage(42)).toBeNull();
  });

  it('returns the newest entry for a message when there are several', async () => {
    await seedVerdicts([
      verdict('older', 42, '2026-12-07T08:00:00.000Z'),
      verdict('newer', 42, '2026-12-07T09:30:00.000Z'),
    ]);

    expect((await securityVerdictHistoryRepo.findLatestForMessage(42))?.id).toBe('newer');
  });
});
