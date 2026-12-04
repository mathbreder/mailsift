import { assertPassive } from '../domain/passive-analysis-policy.js';

/**
 * Boundary gate for the passive pipeline. Each extraction step is passed
 * through here so that an operation name outside `PASSIVE_OPERATIONS` aborts
 * before the step body runs. Throws `PassiveAnalysisViolationError` on
 * violation; the step itself is never invoked in that case.
 */
export function runPassiveStep<T>(operation: string, step: () => T): T {
  assertPassive(operation);
  return step();
}
