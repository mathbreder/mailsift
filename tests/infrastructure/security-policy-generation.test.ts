import { describe, expect, it } from 'vitest';
import { createSecurityPolicyGenerationTracker } from '../../src/infrastructure/settings/security-policy-generation.js';

describe('security policy generation', () => {
  it('invalidates and aborts operations for every policy revision', () => {
    const tracker = createSecurityPolicyGenerationTracker();
    const first = tracker.beginOperation();

    expect(first.isCurrent()).toBe(true);
    expect(first.signal.aborted).toBe(false);

    tracker.invalidate();

    expect(first.isCurrent()).toBe(false);
    expect(first.signal.aborted).toBe(true);

    const afterRollback = tracker.beginOperation();
    expect(afterRollback.isCurrent()).toBe(true);
    expect(afterRollback.generation.revision).not.toBe(first.generation.revision);

    tracker.invalidate();
    const afterRestore = tracker.beginOperation();
    expect(afterRestore.isCurrent()).toBe(true);
    expect(afterRestore.generation.revision).not.toBe(first.generation.revision);
    expect(afterRestore.generation.revision).not.toBe(afterRollback.generation.revision);
  });

  it('does not allow an operation generation to be reused by another extension session', () => {
    const previousSession = createSecurityPolicyGenerationTracker();
    const oldOperation = previousSession.beginOperation();
    previousSession.invalidate();

    const restartedSession = createSecurityPolicyGenerationTracker();
    expect(restartedSession.isCurrent(oldOperation.generation)).toBe(false);
    expect(restartedSession.beginOperation().isCurrent()).toBe(true);
  });

  it('cancels every active request but leaves disposed requests alone', () => {
    const tracker = createSecurityPolicyGenerationTracker();
    const active = tracker.beginOperation();
    const completed = tracker.beginOperation();
    completed.dispose();

    tracker.invalidate();

    expect(active.signal.aborted).toBe(true);
    expect(completed.signal.aborted).toBe(false);
  });
});
