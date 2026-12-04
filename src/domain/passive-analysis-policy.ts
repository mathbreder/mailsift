/**
 * Policy for passive (deterministic) email analysis.
 *
 * Passive analysis works only on data already held locally: subject, plain
 * text body, link hrefs, attachment file names and the authentication results
 * header. It must never open a network or DNS connection, render mail content,
 * or read attachment bytes. The policy object documents those limits as data
 * so tests and the application gate can enforce them.
 *
 * Dependency-free on purpose: the domain layer must not import from
 * application or infrastructure code.
 */

export const PASSIVE_ANALYSIS_POLICY = Object.freeze({
  networkAllowed: false,
  dnsAllowed: false,
  renderingAllowed: false,
  attachmentBytesAllowed: false,
} as const);

export type PassiveAnalysisPolicy = typeof PASSIVE_ANALYSIS_POLICY;

/**
 * Operation names the passive pipeline may perform. Every name is a pure,
 * local step; none of them performs I/O outside the local data already read.
 */
export const PASSIVE_OPERATIONS = [
  'detect-prompt-injection',
  'detect-security-signals',
] as const;

export type PassiveOperation = (typeof PASSIVE_OPERATIONS)[number];

/**
 * Thrown when passive analysis is asked to perform an operation that is not
 * in `PASSIVE_OPERATIONS`, including malformed or non-string operation names.
 */
export class PassiveAnalysisViolationError extends Error {
  readonly operation: string;

  constructor(operation: unknown) {
    const label = typeof operation === 'string' ? JSON.stringify(operation) : String(typeof operation);
    super(`Operation ${label} is not permitted during passive analysis.`);
    this.name = 'PassiveAnalysisViolationError';
    this.operation = typeof operation === 'string' ? operation : label;
  }
}

/**
 * Type guard: true only when `value` is exactly one of `PASSIVE_OPERATIONS`.
 * Uses an exact array match so inherited object keys such as `constructor`
 * or `__proto__` are rejected.
 */
export function isPassiveOperation(value: unknown): value is PassiveOperation {
  return typeof value === 'string' && (PASSIVE_OPERATIONS as readonly string[]).includes(value);
}

/**
 * Asserts that `operation` is a permitted passive operation.
 *
 * @throws {PassiveAnalysisViolationError} when the name is not allowed.
 */
export function assertPassive(operation: unknown): asserts operation is PassiveOperation {
  if (!isPassiveOperation(operation)) {
    throw new PassiveAnalysisViolationError(operation);
  }
}
