/**
 * Nearest-rank percentile over a copy of the samples. Returns null for an
 * empty list so callers never report a fabricated value.
 */
export function percentile(samples: readonly number[], p: number): number | null {
  if (!(p >= 0 && p <= 100)) throw new RangeError('percentile must be between 0 and 100');
  if (samples.length === 0) return null;
  const sorted = [...samples].sort((a, b) => a - b);
  const index = Math.max(0, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.min(index, sorted.length - 1)];
}

export function median(samples: readonly number[]): number | null {
  return percentile(samples, 50);
}
