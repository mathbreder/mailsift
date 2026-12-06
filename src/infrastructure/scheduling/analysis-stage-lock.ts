/**
 * In-process, per-key mutual exclusion for analysis stages. The background
 * page is the only writer, so a promise chain per key is enough to keep a
 * manual and an automatic run of the same stage on the same message from
 * overlapping. Keys of different messages never block each other.
 */

const tails = new Map<string, Promise<unknown>>();

/** Runs `work` after every earlier holder of `key` has finished, success or not. */
export function runExclusive<T>(key: string, work: () => Promise<T>): Promise<T> {
  const previous = tails.get(key) ?? Promise.resolve();
  const next = previous.then(work, work);
  const tail = next.then(
    () => undefined,
    () => undefined
  );
  tails.set(key, tail);
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key);
  });
  return next;
}
