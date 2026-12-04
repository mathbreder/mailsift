import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PSL_SOURCE, lookupPublicSuffix } from '../../../src/infrastructure/domain/psl-source';

const repoRoot = resolve(fileURLToPath(new URL('../../..', import.meta.url)));

describe('PSL_SOURCE provenance', () => {
  it('names the tldts package under the MIT license', () => {
    expect(PSL_SOURCE.package).toBe('tldts');
    expect(PSL_SOURCE.license).toBe('MIT');
  });

  it('records the installed tldts version, not a guessed one', () => {
    const installed = JSON.parse(
      readFileSync(join(repoRoot, 'node_modules/tldts/package.json'), 'utf8')
    ) as { version: string };
    expect(PSL_SOURCE.packageVersion).toBe(installed.version);
  });

  it('records the PSL revision as unknown because tldts does not expose it', () => {
    expect(PSL_SOURCE.pslVersion).toBe('unknown');
    expect(PSL_SOURCE.pslCommitDate).toBe('unknown');
  });
});

describe('lookupPublicSuffix', () => {
  it('separates ICANN compound suffixes', () => {
    expect(lookupPublicSuffix('example.co.uk')).toEqual({
      publicSuffix: 'co.uk',
      registrableDomain: 'example.co.uk',
      isPrivate: false,
    });
  });

  it('marks private-section suffixes as private', () => {
    expect(lookupPublicSuffix('user.github.io')).toEqual({
      publicSuffix: 'github.io',
      registrableDomain: 'user.github.io',
      isPrivate: true,
    });
  });
});
