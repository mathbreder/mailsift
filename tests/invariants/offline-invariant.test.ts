import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Files under src/ that are allowed to reference `fetch(` or `XMLHttpRequest`.
 * Measured at the time this invariant was introduced; every entry makes a
 * network request today. Adding a file here is a security-relevant decision
 * and must be reviewed against docs/wiki/security-overview.md.
 */
const ALLOWED_NETWORK_FILES: readonly string[] = [
  'src/infrastructure/ollama/direct-ollama-client.ts',
  'src/infrastructure/ollama/generic-openai-client.ts',
  'src/infrastructure/threat-intel/urlscan-client.ts',
  'src/infrastructure/threat-intel/virustotal-client.ts',
  'src/ui/popup/popup.ts',
];

const NETWORK_PATTERN = /\bfetch\s*\(|\bXMLHttpRequest\b/;

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const srcRoot = join(repoRoot, 'src');

function listSourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return listSourceFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

function toRepoPath(absolute: string): string {
  return relative(repoRoot, absolute).split(sep).join('/');
}

/**
 * Drops lines that are only comment text (line comments and JSDoc/block
 * comment lines) so that documentation mentioning `fetch()` does not count as
 * a network call. Code lines are checked verbatim.
 */
function hasNetworkCall(source: string): boolean {
  return source
    .split(/\r?\n/)
    .filter((line) => {
      const trimmed = line.trimStart();
      return !(trimmed.startsWith('//') || trimmed.startsWith('/*') || /^\*(\s|$)/.test(trimmed));
    })
    .some((line) => NETWORK_PATTERN.test(line));
}

function filesWithNetworkCalls(): string[] {
  return listSourceFiles(srcRoot)
    .filter((file) => hasNetworkCall(readFileSync(file, 'utf8')))
    .map(toRepoPath)
    .sort();
}

describe('offline invariant', () => {
  it('only allowlisted src files reference fetch( or XMLHttpRequest', () => {
    const allowed = new Set(ALLOWED_NETWORK_FILES);
    const unexpected = filesWithNetworkCalls().filter((file) => !allowed.has(file));

    expect(unexpected).toEqual([]);
  });

  it('has no stale allowlist entries', () => {
    const actual = new Set(filesWithNetworkCalls());
    const stale = ALLOWED_NETWORK_FILES.filter((file) => !actual.has(file));

    expect(stale).toEqual([]);
  });
});
