import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { denyNetwork } from '../support/deny-network';

denyNetwork();

/**
 * Entry modules of the passive (deterministic, offline) analysis path. The
 * invariant walks every relative import reachable from these, so detectors
 * pulled in transitively are checked too.
 */
const PASSIVE_ENTRY_MODULES: readonly string[] = [
  'src/domain/passive-analysis-policy.ts',
  'src/application/passive-analysis-gate.ts',
  'src/application/passive-analysis-pipeline.ts',
];

/** Detectors the passive path must reach; guards against an empty closure passing vacuously. */
const REQUIRED_PASSIVE_MODULES: readonly string[] = [
  'src/domain/prompt-injection-detector.ts',
  'src/domain/security-signal-detector.ts',
];

/** Directories the passive path must never import from. */
const FORBIDDEN_IMPORT_PREFIXES: readonly string[] = [
  'src/infrastructure/threat-intel/',
  'src/infrastructure/ollama/',
];

const NETWORK_PATTERN = /\bfetch\s*\(|\bXMLHttpRequest\b/;

const IMPORT_PATTERN = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)['"]([^'"]+)['"]/g;

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const analyzeUseCasePath = join(repoRoot, 'src/application/analyze-email-security.use-case.ts');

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

/** Resolves a relative import to a repo-relative `.ts` path; bare specifiers return undefined. */
function resolveRelativeImport(fromAbsolute: string, specifier: string): string | undefined {
  if (!specifier.startsWith('.')) {
    return undefined;
  }
  const target = resolve(dirname(fromAbsolute), specifier).replace(/\.js$/, '.ts');
  return toRepoPath(target);
}

function importedSpecifiers(source: string): string[] {
  return [...source.matchAll(IMPORT_PATTERN)].map((match) => match[1] ?? '');
}

/** Transitive closure of relative imports, starting from the passive entry modules. */
function passiveClosure(): { modules: string[]; missing: string[] } {
  const visited = new Set<string>();
  const missing: string[] = [];
  const queue = [...PASSIVE_ENTRY_MODULES];

  while (queue.length > 0) {
    const repoPath = queue.shift() as string;
    if (visited.has(repoPath)) {
      continue;
    }
    visited.add(repoPath);

    const absolute = join(repoRoot, repoPath);
    if (!existsSync(absolute)) {
      missing.push(repoPath);
      continue;
    }

    for (const specifier of importedSpecifiers(readFileSync(absolute, 'utf8'))) {
      const next = resolveRelativeImport(absolute, specifier);
      if (next !== undefined) {
        queue.push(next);
      }
    }
  }

  return { modules: [...visited].sort(), missing };
}

describe('passive analysis path is offline', () => {
  const closure = passiveClosure();

  it('every passive entry module exists', () => {
    expect(closure.missing).toEqual([]);
  });

  it('reaches the detectors the passive path must run', () => {
    expect(closure.modules).toEqual(expect.arrayContaining([...REQUIRED_PASSIVE_MODULES]));
  });

  it('imports no threat-intel or ollama module, directly or transitively', () => {
    const forbidden = closure.modules.filter((file) =>
      FORBIDDEN_IMPORT_PREFIXES.some((prefix) => file.startsWith(prefix))
    );

    expect(forbidden).toEqual([]);
  });

  it('references no fetch( or XMLHttpRequest', () => {
    const networkFiles = closure.modules.filter((file) =>
      hasNetworkCall(readFileSync(join(repoRoot, file), 'utf8'))
    );

    expect(networkFiles).toEqual([]);
  });

  it('routes the security use case through the passive pipeline', () => {
    const source = readFileSync(analyzeUseCasePath, 'utf8');

    expect(source).toMatch(/from '\.\/passive-analysis-pipeline\.js'/);
    expect(source).toMatch(/\brunPassiveAnalysis\(/);
    expect(source).not.toMatch(/\bdetectPromptInjection\(/);
    expect(source).not.toMatch(/\bdetectSecuritySignals\(/);
  });
});
