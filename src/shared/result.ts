/**
 * Result type — functional pattern for operations that can fail.
 *
 * Usage:
 *   function divide(a: number, b: number): Result<number> {
 *     if (b === 0) return { success: false, error: new Error('division by zero') };
 *     return { success: true, value: a / b };
 *   }
 *
 *   const r = divide(10, 2);
 *   if (r.success) console.log(r.value);
 *   else console.error(r.error.message);
 */

export type Result<T, E = Error> =
  | { success: true; value: T }
  | { success: false; error: E };

/**
 * Creates a successful Result.
 */
export function ok<T>(value: T): Result<T, never> {
  return { success: true, value };
}

/**
 * Creates a failure Result.
 */
export function fail<E = Error>(error: E): Result<never, E> {
  return { success: false, error };
}

/**
 * Unwraps a Result, throwing the error if it's a failure.
 * Useful at points where failure must interrupt the flow.
 */
export function unwrap<T>(result: Result<T>): T {
  if (result.success) return result.value;
  throw result.error;
}
