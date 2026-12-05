/**
 * Optimal string alignment distance (Damerau-Levenshtein with at most one
 * transposition per pair), bounded by `maxDistance`. Compares code points, so
 * non-ASCII labels are measured per character.
 *
 * Returns the exact distance when it is at most `maxDistance`, otherwise
 * `maxDistance + 1`. Inputs longer than `MAX_COMPARED_LENGTH` code points are
 * reported as out of bound without computing the table.
 */
const MAX_COMPARED_LENGTH = 255;

export function boundedEditDistance(a: string, b: string, maxDistance: number): number {
  const exceeded = maxDistance + 1;
  if (!Number.isInteger(maxDistance) || maxDistance < 0) return exceeded;

  const left = Array.from(a);
  const right = Array.from(b);
  if (left.length > MAX_COMPARED_LENGTH || right.length > MAX_COMPARED_LENGTH) return exceeded;
  if (Math.abs(left.length - right.length) > maxDistance) return exceeded;

  let twoRowsAbove: number[] = [];
  let previous: number[] = Array.from({ length: right.length + 1 }, (_, index) => index);

  for (let i = 1; i <= left.length; i++) {
    const current: number[] = [i];
    let rowMinimum = i;

    for (let j = 1; j <= right.length; j++) {
      const substitutionCost = left[i - 1] === right[j - 1] ? 0 : 1;
      let value = Math.min(
        previous[j] + 1,
        current[j - 1] + 1,
        previous[j - 1] + substitutionCost
      );
      if (i > 1 && j > 1 && left[i - 1] === right[j - 2] && left[i - 2] === right[j - 1]) {
        value = Math.min(value, twoRowsAbove[j - 2] + 1);
      }
      current.push(value);
      if (value < rowMinimum) rowMinimum = value;
    }

    if (rowMinimum > maxDistance) return exceeded;
    twoRowsAbove = previous;
    previous = current;
  }

  const distance = previous[right.length];
  return distance > maxDistance ? exceeded : distance;
}
