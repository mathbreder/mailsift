import {
  normalizeSecurityRollout,
  type SecurityRollbackPersistence,
  type SecurityRolloutState,
} from '../../domain/security-rollout.js';
import { runExclusive } from '../scheduling/analysis-stage-lock.js';
import { securityPolicyGeneration } from './security-policy-generation.js';

const KEY = 'security_rollout_v1';
const ROLLBACK_INTENT_KEY = 'security_rollout_rollback_intent_v1';
const ROLLBACK_INTENT = Object.freeze({ version: 1, active: true });
const POLICY_LOCK = 'security-policy-effects';

interface RolloutStorage {
  get(keys: string[]): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
  remove(key: string): Promise<void>;
}

interface GenerationInvalidator {
  invalidate(): unknown;
}

type Serialize = <T>(key: string, work: () => Promise<T>) => Promise<T>;

export interface SecurityRolloutSnapshot {
  readonly state: SecurityRolloutState | null;
  readonly rollbackPersistence: SecurityRollbackPersistence;
}

function isRollbackIntent(raw: unknown): boolean {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const value = raw as Record<string, unknown>;
  return Object.keys(value).sort().join(',') === 'active,version' && value.version === 1 && value.active === true;
}

export function createSecurityRolloutSettingsRepo(
  storage: RolloutStorage,
  generation: GenerationInvalidator,
  serialize: Serialize = runExclusive
) {
  let rollbackLatched = false;
  let rollbackPersistence: SecurityRollbackPersistence = 'inactive';
  let requestRevision = 0;

  const latch = (status: SecurityRollbackPersistence): void => {
    if (!rollbackLatched) generation.invalidate();
    rollbackLatched = true;
    rollbackPersistence = status;
  };

  const failClosedState = (state: SecurityRolloutState | null): SecurityRolloutState | null =>
    state ? { ...state, complementDisabled: true } : null;

  const getSnapshot = async (): Promise<SecurityRolloutSnapshot> => {
    const revision = requestRevision;
    let stored: Record<string, unknown>;
    try {
      stored = await storage.get([KEY, ROLLBACK_INTENT_KEY]);
    } catch {
      if (revision !== requestRevision) return getSnapshot();
      latch('unavailable');
      return { state: null, rollbackPersistence: 'unavailable' };
    }
    if (revision !== requestRevision) return getSnapshot();

    const rawState = stored[KEY];
    const rawIntent = stored[ROLLBACK_INTENT_KEY];
    const state = normalizeSecurityRollout(rawState);
    const hasIntent = rawIntent !== undefined;

    if (hasIntent) {
      if (!rollbackLatched) latch(isRollbackIntent(rawIntent) ? 'pending' : 'unavailable');
      else if (!isRollbackIntent(rawIntent)) rollbackPersistence = 'unavailable';
      else if (rollbackPersistence === 'inactive' || rollbackPersistence === 'persisted' || rollbackPersistence === 'failed') {
        rollbackPersistence = 'pending';
      }
    }

    if (!state) {
      latch('unavailable');
      return { state: null, rollbackPersistence: 'unavailable' };
    }

    if (state.complementDisabled) {
      if (!rollbackLatched) latch(hasIntent ? 'pending' : 'persisted');
      else if (!hasIntent && rollbackPersistence === 'inactive') rollbackPersistence = 'persisted';
      return { state: failClosedState(state), rollbackPersistence };
    }

    if (rollbackLatched) {
      if (!hasIntent && rollbackPersistence === 'inactive') rollbackPersistence = 'failed';
      return { state: failClosedState(state), rollbackPersistence };
    }

    return { state, rollbackPersistence: 'inactive' };
  };

  return {
    async getSnapshot(): Promise<SecurityRolloutSnapshot> {
      return getSnapshot();
    },

    async get(): Promise<SecurityRolloutState | null> {
      return (await getSnapshot()).state;
    },

    async save(state: SecurityRolloutState): Promise<void> {
      const normalized = normalizeSecurityRollout(state);
      if (!normalized) throw new Error('Invalid security rollout state.');
      if (!normalized.complementDisabled && rollbackLatched) {
        throw new Error('Explicit restoration is required while rollback is active.');
      }

      const revision = ++requestRevision;
      if (normalized.complementDisabled) {
        latch('pending');
      }

      try {
        await serialize(POLICY_LOCK, async () => {
          if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
          if (!normalized.complementDisabled) generation.invalidate();
          if (normalized.complementDisabled) {
            // Persist the intent first. If writing the state fails or the
            // worker stops between writes, startup still fails closed.
            await storage.set({ [ROLLBACK_INTENT_KEY]: ROLLBACK_INTENT });
            if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
            await storage.set({ [KEY]: normalized });
            if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
            await storage.remove(ROLLBACK_INTENT_KEY);
            if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
            rollbackLatched = true;
            rollbackPersistence = 'persisted';
            requestRevision++;
            return;
          }
          await storage.set({ [KEY]: normalized });
          if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
          requestRevision++;
        });
      } catch {
        if (revision === requestRevision) {
          if (normalized.complementDisabled) rollbackPersistence = 'failed';
          requestRevision++;
        }
        throw new Error(normalized.complementDisabled
          ? 'security_rollback_persistence_failed'
          : 'security_rollout_persistence_failed');
      }
    },

    async restore(state: SecurityRolloutState): Promise<void> {
      const normalized = normalizeSecurityRollout(state);
      if (!normalized || normalized.complementDisabled) {
        throw new Error('Invalid explicit security rollout restoration.');
      }
      if (!rollbackLatched || !['persisted', 'restore-failed'].includes(rollbackPersistence)) {
        throw new Error('security_rollback_persistence_pending');
      }

      const revision = ++requestRevision;
      generation.invalidate();
      rollbackPersistence = 'restoring';
      try {
        await serialize(POLICY_LOCK, async () => {
          if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
          // Re-establish the durable intent before restoration. Keep it until
          // the final explicit production write succeeds so startup remains
          // deterministic if the worker stops mid-restoration.
          await storage.set({ [ROLLBACK_INTENT_KEY]: ROLLBACK_INTENT });
          if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
          await storage.set({ [KEY]: { ...normalized, complementDisabled: true } });
          if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
          await storage.set({ [KEY]: normalized });
          if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
          await storage.remove(ROLLBACK_INTENT_KEY);
          if (revision !== requestRevision) throw new Error('Security rollout update superseded.');
          requestRevision++;
          rollbackLatched = false;
          rollbackPersistence = 'inactive';
          generation.invalidate();
        });
      } catch {
        if (revision === requestRevision) {
          rollbackPersistence = 'restore-failed';
          requestRevision++;
        }
        throw new Error('security_rollback_restore_failed');
      }
    },
  };
}

const browserLocalStorage: RolloutStorage = {
  get: (keys) => browser.storage.local.get(keys),
  set: (items) => browser.storage.local.set(items),
  remove: (keys) => browser.storage.local.remove(keys),
};

export const securityRolloutSettingsRepo = createSecurityRolloutSettingsRepo(
  browserLocalStorage,
  securityPolicyGeneration
);
