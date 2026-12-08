import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createSecurityRolloutSettingsRepo } from '../../src/infrastructure/settings/security-rollout-settings.js';
import { resolveSecurityPolicy } from '../../src/domain/security-rollout.js';
import { runExclusive } from '../../src/infrastructure/scheduling/analysis-stage-lock.js';
import { createSecurityPolicyGenerationTracker } from '../../src/infrastructure/settings/security-policy-generation.js';
import { createBrowserStub, type BrowserStub } from '../support/browser-stub.js';
import { settingsRepo } from '../../src/infrastructure/settings/settings.js';

let browserStub: BrowserStub;
let repo: ReturnType<typeof createSecurityRolloutSettingsRepo>;
let generation: ReturnType<typeof createSecurityPolicyGenerationTracker>;
const key = 'security_rollout_v1';
const rollbackIntentKey = 'security_rollout_rollback_intent_v1';

beforeEach(() => {
  browserStub = createBrowserStub();
  vi.stubGlobal('browser', browserStub);
  generation = createSecurityPolicyGenerationTracker();
  repo = createSecurityRolloutSettingsRepo(browserStub.storage.local, generation);
});

afterEach(() => vi.unstubAllGlobals());

describe('security rollout settings storage', () => {
  it('defaults a fresh install to advisory without writing settings', async () => {
    expect(await repo.get()).toEqual({ version: 1, mode: 'advisory', complementDisabled: false });
    expect(await browserStub.storage.local.get(key)).toEqual({});
  });

  it('preserves explicit mode, rollback state and unrelated security history', async () => {
    const history = [{ id: 'synthetic-verdict', classification: 'suspicious' }];
    const correction = [{ id: 'synthetic-correction', verdictId: 'synthetic-verdict' }];
    await browserStub.storage.local.set({
      [key]: { version: 1, mode: 'production', complementDisabled: true },
      security_verdict_history: history,
      verdict_corrections: correction,
      ai_settings: { privacyMode: 'local' },
    });

    expect(await repo.get()).toEqual({ version: 1, mode: 'production', complementDisabled: true });
    expect(await browserStub.storage.local.get(['security_verdict_history', 'verdict_corrections', 'ai_settings'])).toEqual({
      security_verdict_history: history,
      verdict_corrections: correction,
      ai_settings: { privacyMode: 'local' },
    });
  });

  it('fails closed for missing required fields and unknown versions', async () => {
    for (const invalid of [
      { version: 1, mode: 'production' },
      { version: 2, mode: 'production', complementDisabled: false },
      { version: 1, mode: 'unknown', complementDisabled: false },
      null,
    ]) {
      await browserStub.storage.local.set({ [key]: invalid });
      const state = await repo.get();
      expect(state).toBeNull();
      expect(resolveSecurityPolicy(state, 'local', true)).toMatchObject({ safe: false, callAi: false, allowAutomaticActions: false });
    }
  });

  it('serializes a rollback write against a pending effect section', async () => {
    let release!: () => void;
    const effectGate = new Promise<void>((resolve) => { release = resolve; });
    const effect = runExclusive('security-policy-effects', async () => effectGate);
    const rollback = repo.save({ version: 1, mode: 'production', complementDisabled: true });

    expect(await browserStub.storage.local.get(key)).toEqual({});
    release();
    await Promise.all([effect, rollback]);
    expect(await repo.get()).toEqual({ version: 1, mode: 'production', complementDisabled: true });
  });

  it('does not let a rejected mode save supersede a queued rollback', async () => {
    await browserStub.storage.local.set({
      [key]: { version: 1, mode: 'production', complementDisabled: false },
    });
    let release!: () => void;
    const effectGate = new Promise<void>((resolve) => { release = resolve; });
    const effect = runExclusive('security-policy-effects', async () => effectGate);
    const rollback = repo.save({ version: 1, mode: 'production', complementDisabled: true });

    await expect(repo.save({ version: 1, mode: 'advisory', complementDisabled: false }))
      .rejects.toThrow('Explicit restoration is required');
    release();
    await Promise.all([effect, rollback]);

    expect(await browserStub.storage.local.get(key)).toEqual({
      [key]: { version: 1, mode: 'production', complementDisabled: true },
    });
    expect((await browserStub.storage.local.get(rollbackIntentKey))[rollbackIntentKey]).toBeUndefined();
  });

  it('invalidates active security operations for rollback and explicit restoration', async () => {
    const oldOperation = generation.beginOperation();
    await repo.save({ version: 1, mode: 'production', complementDisabled: true });
    expect(oldOperation.isCurrent()).toBe(false);
    expect(oldOperation.signal.aborted).toBe(true);

    const rollbackGeneration = generation.beginOperation();
    await repo.restore({ version: 1, mode: 'production', complementDisabled: false });
    expect(rollbackGeneration.isCurrent()).toBe(false);
    expect(rollbackGeneration.generation.revision).not.toBe(oldOperation.generation.revision);
    expect(generation.beginOperation().isCurrent()).toBe(true);
  });

  it('discards a rollout read that finishes after explicit restoration', async () => {
    await browserStub.storage.local.set({
      [key]: { version: 1, mode: 'production', complementDisabled: false },
    });
    await repo.save({ version: 1, mode: 'production', complementDisabled: true });

    let readStarted!: () => void;
    let releaseRead!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const originalGet = browserStub.storage.local.get.bind(browserStub.storage.local);
    let holdFirstRead = true;
    browserStub.storage.local.get = async (keys) => {
      const snapshot = await originalGet(keys);
      if (holdFirstRead && Array.isArray(keys) && keys.includes(key)) {
        holdFirstRead = false;
        readStarted();
        await readGate;
      }
      return snapshot;
    };

    const staleRead = repo.getSnapshot();
    await started;
    await repo.restore({ version: 1, mode: 'production', complementDisabled: false });
    releaseRead();

    await expect(staleRead).resolves.toEqual({
      state: { version: 1, mode: 'production', complementDisabled: false },
      rollbackPersistence: 'inactive',
    });
    expect(await browserStub.storage.local.get(key)).toEqual({
      [key]: { version: 1, mode: 'production', complementDisabled: false },
    });
  });

  it('rechecks a read started during restoration before it can relatch rollback', async () => {
    await browserStub.storage.local.set({
      [key]: { version: 1, mode: 'production', complementDisabled: false },
    });
    let holdAfterSerializedWork = false;
    let serializedWorkFinished!: () => void;
    let releaseSerializedWork!: () => void;
    const workFinished = new Promise<void>((resolve) => { serializedWorkFinished = resolve; });
    const workGate = new Promise<void>((resolve) => { releaseSerializedWork = resolve; });
    const serialize = async <T>(lockKey: string, work: () => Promise<T>): Promise<T> => {
      const result = await runExclusive(lockKey, work);
      if (holdAfterSerializedWork) {
        holdAfterSerializedWork = false;
        serializedWorkFinished();
        await workGate;
      }
      return result;
    };
    repo = createSecurityRolloutSettingsRepo(browserStub.storage.local, generation, serialize);
    await repo.save({ version: 1, mode: 'production', complementDisabled: true });

    let releaseIntentWrite!: () => void;
    let intentWriteStarted!: () => void;
    const intentStarted = new Promise<void>((resolve) => { intentWriteStarted = resolve; });
    const intentGate = new Promise<void>((resolve) => { releaseIntentWrite = resolve; });
    const originalSet = browserStub.storage.local.set.bind(browserStub.storage.local);
    let holdIntentWrite = true;
    browserStub.storage.local.set = async (items) => {
      await originalSet(items);
      if (holdIntentWrite && Object.hasOwn(items, rollbackIntentKey)) {
        holdIntentWrite = false;
        intentWriteStarted();
        await intentGate;
      }
    };

    let readStarted!: () => void;
    let releaseRead!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const originalGet = browserStub.storage.local.get.bind(browserStub.storage.local);
    let holdFirstRead = true;
    browserStub.storage.local.get = async (keys) => {
      const snapshot = await originalGet(keys);
      if (holdFirstRead && Array.isArray(keys) && keys.includes(key)) {
        holdFirstRead = false;
        readStarted();
        await readGate;
      }
      return snapshot;
    };

    holdAfterSerializedWork = true;
    const restoration = repo.restore({ version: 1, mode: 'production', complementDisabled: false });
    await intentStarted;
    const staleRead = repo.getSnapshot();
    await started;
    releaseIntentWrite();
    await workFinished;
    releaseRead();

    await expect(staleRead).resolves.toEqual({
      state: { version: 1, mode: 'production', complementDisabled: false },
      rollbackPersistence: 'inactive',
    });
    releaseSerializedWork();
    await restoration;
    expect(await browserStub.storage.local.get(key)).toEqual({
      [key]: { version: 1, mode: 'production', complementDisabled: false },
    });
  });

  it('rejects invalid writes without modifying stored state', async () => {
    await browserStub.storage.local.set({ [key]: { version: 1, mode: 'advisory', complementDisabled: false } });
    await expect(repo.save({ version: 1, mode: 'bad' as never, complementDisabled: false })).rejects.toThrow();
    expect((await browserStub.storage.local.get(key))[key]).toEqual({ version: 1, mode: 'advisory', complementDisabled: false });
  });

  it('keeps the effective rollback latched when its first storage write fails', async () => {
    await browserStub.storage.local.set({ [key]: { version: 1, mode: 'production', complementDisabled: false } });
    const oldOperation = generation.beginOperation();
    const originalSet = browserStub.storage.local.set.bind(browserStub.storage.local);
    browserStub.storage.local.set = async (items) => {
      if (Object.hasOwn(items, rollbackIntentKey)) throw new Error('synthetic storage failure');
      return originalSet(items);
    };

    await expect(repo.save({ version: 1, mode: 'production', complementDisabled: true }))
      .rejects.toThrow('security_rollback_persistence_failed');

    expect(oldOperation.signal.aborted).toBe(true);
    const snapshot = await repo.getSnapshot();
    expect(snapshot).toMatchObject({
      state: { version: 1, mode: 'production', complementDisabled: true },
      rollbackPersistence: 'failed',
    });
    expect(resolveSecurityPolicy(snapshot.state, 'local', true)).toMatchObject({
      safe: true, callAi: false, effectiveAi: false, allowAutomaticActions: false,
    });
    await expect(repo.save({ version: 1, mode: 'production', complementDisabled: false }))
      .rejects.toThrow('Explicit restoration is required');
  });

  it('recovers a failed rollback write only after a successful explicit retry', async () => {
    await browserStub.storage.local.set({ [key]: { version: 1, mode: 'production', complementDisabled: false } });
    const originalSet = browserStub.storage.local.set.bind(browserStub.storage.local);
    browserStub.storage.local.set = async (items) => {
      if (Object.hasOwn(items, rollbackIntentKey)) throw new Error('synthetic storage failure');
      return originalSet(items);
    };
    await expect(repo.save({ version: 1, mode: 'production', complementDisabled: true })).rejects.toThrow();
    expect((await repo.getSnapshot()).rollbackPersistence).toBe('failed');

    browserStub.storage.local.set = originalSet;
    await repo.save({ version: 1, mode: 'production', complementDisabled: true });
    expect(await browserStub.storage.local.get(key)).toEqual({
      [key]: { version: 1, mode: 'production', complementDisabled: true },
    });
    expect(await browserStub.storage.local.get(rollbackIntentKey)).toEqual({});
    expect((await repo.getSnapshot()).rollbackPersistence).toBe('persisted');
  });

  it('remains latched after repeated failed rollback persistence attempts', async () => {
    await browserStub.storage.local.set({ [key]: { version: 1, mode: 'production', complementDisabled: false } });
    browserStub.storage.local.set = async () => { throw new Error('synthetic storage failure'); };
    for (let attempt = 0; attempt < 2; attempt++) {
      await expect(repo.save({ version: 1, mode: 'production', complementDisabled: true })).rejects.toThrow();
      expect(await repo.get()).toMatchObject({ mode: 'production', complementDisabled: true });
      expect((await repo.getSnapshot()).rollbackPersistence).toBe('failed');
    }
  });

  it('recovers a durable rollback intent after creating a new repository session', async () => {
    await browserStub.storage.local.set({
      [key]: { version: 1, mode: 'production', complementDisabled: false },
      [rollbackIntentKey]: { version: 1, active: true },
    });
    const restartedRepo = createSecurityRolloutSettingsRepo(browserStub.storage.local, createSecurityPolicyGenerationTracker());

    expect(await restartedRepo.getSnapshot()).toEqual({
      state: { version: 1, mode: 'production', complementDisabled: true },
      rollbackPersistence: 'pending',
    });
    await restartedRepo.save({ version: 1, mode: 'production', complementDisabled: true });
    expect((await restartedRepo.getSnapshot()).rollbackPersistence).toBe('persisted');
    expect(await browserStub.storage.local.get(rollbackIntentKey)).toEqual({});
  });

  it('retains a durable intent when the rollout-state write fails and recovers on restart', async () => {
    await browserStub.storage.local.set({ [key]: { version: 1, mode: 'production', complementDisabled: false } });
    const originalSet = browserStub.storage.local.set.bind(browserStub.storage.local);
    browserStub.storage.local.set = async (items) => {
      if (Object.hasOwn(items, key)) throw new Error('synthetic rollout-state failure');
      return originalSet(items);
    };

    await expect(repo.save({ version: 1, mode: 'production', complementDisabled: true }))
      .rejects.toThrow('security_rollback_persistence_failed');
    expect((await repo.getSnapshot()).rollbackPersistence).toBe('pending');
    expect((await browserStub.storage.local.get(rollbackIntentKey))[rollbackIntentKey]).toEqual({ version: 1, active: true });

    browserStub.storage.local.set = originalSet;
    const restartedRepo = createSecurityRolloutSettingsRepo(browserStub.storage.local, createSecurityPolicyGenerationTracker());
    expect(await restartedRepo.getSnapshot()).toEqual({
      state: { version: 1, mode: 'production', complementDisabled: true },
      rollbackPersistence: 'pending',
    });
  });

  it('fails closed after complete storage failure and does not claim a durable rollback', async () => {
    const originalGet = browserStub.storage.local.get;
    browserStub.storage.local.get = async () => { throw new Error('storage unavailable'); };
    browserStub.storage.local.set = async () => { throw new Error('storage unavailable'); };
    browserStub.storage.local.remove = async () => { throw new Error('storage unavailable'); };

    expect(await repo.getSnapshot()).toEqual({ state: null, rollbackPersistence: 'unavailable' });
    await expect(repo.save({ version: 1, mode: 'advisory', complementDisabled: true }))
      .rejects.toThrow('security_rollback_persistence_failed');
    expect(await repo.getSnapshot()).toEqual({ state: null, rollbackPersistence: 'unavailable' });
    await expect(repo.restore({ version: 1, mode: 'production', complementDisabled: false }))
      .rejects.toThrow();

    browserStub.storage.local.get = originalGet;
  });

  it('rejects a stale concurrent restoration after a newer rollback request', async () => {
    await browserStub.storage.local.set({ [key]: { version: 1, mode: 'production', complementDisabled: false } });
    await repo.save({ version: 1, mode: 'production', complementDisabled: true });
    let entered!: () => void;
    let release!: () => void;
    const enteredWrite = new Promise<void>((resolve) => { entered = resolve; });
    const writeGate = new Promise<void>((resolve) => { release = resolve; });
    const originalSet = browserStub.storage.local.set.bind(browserStub.storage.local);
    let holdNextRolloutWrite = true;
    browserStub.storage.local.set = async (items) => {
      if (holdNextRolloutWrite && Object.hasOwn(items, key)) {
        holdNextRolloutWrite = false;
        entered();
        await writeGate;
      }
      return originalSet(items);
    };

    const restoration = repo.restore({ version: 1, mode: 'production', complementDisabled: false });
    await enteredWrite;
    const newerRollback = repo.save({ version: 1, mode: 'production', complementDisabled: true });
    release();
    await expect(restoration).rejects.toThrow('security_rollback_restore_failed');
    await newerRollback;

    expect(await repo.get()).toEqual({ version: 1, mode: 'production', complementDisabled: true });
    expect((await repo.getSnapshot()).rollbackPersistence).toBe('persisted');
  });

  it('keeps a durable rollback intent when an explicit restoration write fails', async () => {
    await browserStub.storage.local.set({ [key]: { version: 1, mode: 'production', complementDisabled: false } });
    await repo.save({ version: 1, mode: 'production', complementDisabled: true });
    const originalSet = browserStub.storage.local.set.bind(browserStub.storage.local);
    browserStub.storage.local.set = async (items) => {
      const next = items[key] as { complementDisabled?: boolean } | undefined;
      if (next?.complementDisabled === false) throw new Error('synthetic restore write failure');
      return originalSet(items);
    };

    await expect(repo.restore({ version: 1, mode: 'production', complementDisabled: false }))
      .rejects.toThrow('security_rollback_restore_failed');
    expect(await repo.getSnapshot()).toEqual({
      state: { version: 1, mode: 'production', complementDisabled: true },
      rollbackPersistence: 'restore-failed',
    });
    expect((await browserStub.storage.local.get(rollbackIntentKey))[rollbackIntentKey]).toEqual({ version: 1, active: true });

    browserStub.storage.local.set = originalSet;
    await repo.restore({ version: 1, mode: 'production', complementDisabled: false });
    expect(await repo.get()).toEqual({ version: 1, mode: 'production', complementDisabled: false });
    expect(await browserStub.storage.local.get(rollbackIntentKey)).toEqual({});
  });

  it('keeps rollback effective while a legacy AI settings migration owns the policy lock', async () => {
    await browserStub.storage.local.set({
      [key]: { version: 1, mode: 'production', complementDisabled: false },
      ai_settings: {
        provider: 'ollama', baseUrl: 'http://127.0.0.1:11434', model: 'legacy-local-model',
        timeout: 60, myEmails: [],
      },
    });
    let readStarted!: () => void;
    let releaseRead!: () => void;
    const started = new Promise<void>((resolve) => { readStarted = resolve; });
    const readGate = new Promise<void>((resolve) => { releaseRead = resolve; });
    const originalGet = browserStub.storage.local.get.bind(browserStub.storage.local);
    browserStub.storage.local.get = async (keys) => {
      if (keys === 'ai_settings') {
        readStarted();
        await readGate;
      }
      return originalGet(keys);
    };

    const migration = settingsRepo.get();
    await started;
    const rollback = repo.save({ version: 1, mode: 'production', complementDisabled: true });
    expect(await repo.get()).toMatchObject({ complementDisabled: true });
    releaseRead();
    await Promise.all([migration, rollback]);

    expect((await browserStub.storage.local.get('ai_settings')).ai_settings).toMatchObject({ privacyMode: 'local' });
    expect(await repo.get()).toEqual({ version: 1, mode: 'production', complementDisabled: true });
  });
});
