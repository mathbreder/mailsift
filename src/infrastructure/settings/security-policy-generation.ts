/**
 * In-memory generation fence for security-analysis operations.
 *
 * A per-background-session symbol prevents an operation token from a previous
 * extension lifetime from ever matching a new lifetime. The monotonic revision
 * invalidates all operations as soon as a security-relevant setting write
 * begins. Callers serialize invalidation and persisted writes with the shared
 * `security-policy-effects` lock.
 */
export interface SecurityPolicyGeneration {
  readonly session: symbol;
  readonly revision: symbol;
}

export interface SecurityPolicyOperation {
  readonly generation: SecurityPolicyGeneration;
  readonly signal: AbortSignal;
  isCurrent(): boolean;
  dispose(): void;
}

export interface SecurityPolicyGenerationTracker {
  beginOperation(): SecurityPolicyOperation;
  capture(): SecurityPolicyGeneration;
  invalidate(): SecurityPolicyGeneration;
  isCurrent(generation: SecurityPolicyGeneration): boolean;
}

/** A factory keeps session resets deterministic in tests. */
export function createSecurityPolicyGenerationTracker(): SecurityPolicyGenerationTracker {
  const session = Symbol('security-policy-session');
  let revision = Symbol('security-policy-generation');
  const controllers = new Set<AbortController>();

  const capture = (): SecurityPolicyGeneration => Object.freeze({ session, revision });
  const isCurrent = (generation: SecurityPolicyGeneration): boolean =>
    generation.session === session && generation.revision === revision;

  return {
    beginOperation(): SecurityPolicyOperation {
      const generation = capture();
      const controller = new AbortController();
      controllers.add(controller);
      return {
        generation,
        signal: controller.signal,
        isCurrent: () => isCurrent(generation),
        dispose: () => controllers.delete(controller),
      };
    },
    capture,
    invalidate(): SecurityPolicyGeneration {
      revision = Symbol('security-policy-generation');
      for (const controller of controllers) controller.abort();
      controllers.clear();
      return capture();
    },
    isCurrent,
  };
}

export const securityPolicyGeneration = createSecurityPolicyGenerationTracker();
