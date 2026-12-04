import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Import specifiers that the domain layer must never use: third-party parsers
 * (`tldts`, `parse5`) and any module under `src/infrastructure`. The domain
 * depends only on its own modules and receives technical capabilities through
 * ports passed in by the application layer.
 */
const FORBIDDEN_IMPORT_PATTERNS: readonly RegExp[] = [
  /\bfrom\s*['"](?:tldts|parse5)(?:\/[^'"]*)?['"]/,
  /\bimport\s*\(\s*['"](?:tldts|parse5)(?:\/[^'"]*)?['"]/,
  /\bfrom\s*['"](?:\.\.\/)+infrastructure(?:\/[^'"]*)?['"]/,
];

const repoRoot = resolve(fileURLToPath(new URL('../..', import.meta.url)));
const domainRoot = join(repoRoot, 'src/domain');

function listTypeScriptFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return listTypeScriptFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

function toRepoPath(absolute: string): string {
  return relative(repoRoot, absolute).split(sep).join('/');
}

function forbiddenImportsIn(source: string): string[] {
  return FORBIDDEN_IMPORT_PATTERNS.flatMap((pattern) => {
    const match = source.match(pattern);
    return match ? [match[0]] : [];
  });
}

function domainViolations(): Record<string, string[]> {
  const violations: Record<string, string[]> = {};
  for (const file of listTypeScriptFiles(domainRoot)) {
    const found = forbiddenImportsIn(readFileSync(file, 'utf8'));
    if (found.length > 0) {
      violations[toRepoPath(file)] = found;
    }
  }
  return violations;
}

describe('domain layer has no external dependencies', () => {
  it('scans at least one domain source file', () => {
    expect(listTypeScriptFiles(domainRoot).length).toBeGreaterThan(0);
  });

  it('no src/domain file imports tldts, parse5, or src/infrastructure', () => {
    expect(domainViolations()).toEqual({});
  });

  it('the forbidden patterns match each forbidden import form', () => {
    const samples = [
      "import { parse } from 'tldts';",
      "import type { DefaultTreeAdapterTypes } from 'parse5';",
      "export { parse } from 'parse5';",
      "import { x } from '../../infrastructure/html/x.js';",
      "import { x } from '../infrastructure/x.js';",
      'const m = await import("tldts");',
    ];

    for (const sample of samples) {
      expect(forbiddenImportsIn(sample), sample).not.toEqual([]);
    }
  });

  it('the forbidden patterns ignore allowed imports', () => {
    const samples = [
      "import { normalizeHostname } from './domain/normalize-domain.js';",
      "import type { PublicSuffixLookup } from './domain/public-suffix.js';",
      "import { x } from '../shared/result.js';",
    ];

    for (const sample of samples) {
      expect(forbiddenImportsIn(sample), sample).toEqual([]);
    }
  });
});
