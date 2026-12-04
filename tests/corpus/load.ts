import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type CorpusCase, validateCase } from './schema';

/**
 * Directory holding the grouped case files (one JSON array per category).
 */
export const CASES_DIRECTORY = fileURLToPath(new URL('./cases/', import.meta.url));

/**
 * Reads every `*.json` file in the cases directory (sorted by file name), validates
 * each case, and returns them in file order. Throws a single error listing every
 * problem found when any file is unreadable or any case is invalid.
 */
export function loadCorpus(directory: string = CASES_DIRECTORY): CorpusCase[] {
  const files = readdirSync(directory)
    .filter((name) => name.endsWith('.json'))
    .sort();

  if (files.length === 0) {
    throw new Error(`No corpus case files found in ${directory}`);
  }

  const cases: CorpusCase[] = [];
  const failures: string[] = [];

  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(join(directory, file), 'utf8'));
    } catch (error) {
      failures.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }

    if (!Array.isArray(parsed)) {
      failures.push(`${file}: root value must be an array of cases`);
      continue;
    }

    parsed.forEach((candidate: unknown, index: number) => {
      const result = validateCase(candidate);
      if (result.ok) {
        cases.push(candidate as CorpusCase);
      } else {
        failures.push(`${file}[${index}]: ${result.errors.join('; ')}`);
      }
    });
  }

  if (failures.length > 0) {
    throw new Error(`Invalid corpus (${failures.length} problem(s)):\n${failures.join('\n')}`);
  }

  return cases;
}
