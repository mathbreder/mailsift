import type { SecurityClassification } from './security-verdict.js';

/**
 * Reconciles the organizational `suggested_action` with the security verdict.
 * Returns `review` when the security classification is `possible_phishing` or
 * `suspicious` and the suggested action is `ignore`. Every other combination
 * returns `suggested` unchanged.
 *
 * `review` is used instead of a new action such as `junk` or `delete` on
 * purpose. `ALLOWED_ACTIONS` (`src/domain/allowed-categories.ts`) is the
 * validation whitelist of the organizational contract
 * (`src/domain/ai-contracts/organizational-v1.ts`), so a new value would change
 * that contract and the prompt. `review` already exists there and tells the
 * user to look at the email, without moving or deleting it.
 *
 * This function is not wired to any screen, history or use case yet.
 */
export function reconcileSuggestedAction<T extends string>(
  suggested: T,
  securityClassification: SecurityClassification
): T | 'review' {
  const suspicious =
    securityClassification === 'possible_phishing' || securityClassification === 'suspicious';
  if (suspicious && suggested === 'ignore') {
    return 'review';
  }
  return suggested;
}
