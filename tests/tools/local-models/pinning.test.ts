import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseConfig, pinningProblems } from '../../../tools/benchmarks/local-models/config';
import { main } from '../../../tools/benchmarks/local-models/cli';

const EXAMPLE = 'tools/benchmarks/local-models/example-config.json';

async function exampleRaw(): Promise<Record<string, unknown>> {
  return JSON.parse(await readFile(EXAMPLE, 'utf8')) as Record<string, unknown>;
}

function pinned(raw: Record<string, unknown>): Record<string, unknown> {
  const experiments = (raw.experiments as Record<string, unknown>[]).map((e) => ({
    ...e,
    runtimeVersion: 'ollama 0.40.21',
    model: { ...(e.model as Record<string, unknown>), revision: 'sha256:2a654d98e6fba55d452b7043684e9b57a947e393bbffa62485a7aac05ee4eefd' },
  }));
  return { ...raw, experiments, campaign: 'pinned-test' };
}

describe('pinning of runtime versions and model revisions', () => {
  it('flags the shipped placeholder config as not pinned', async () => {
    const config = parseConfig(await exampleRaw());
    const problems = pinningProblems(config);
    expect(problems.length).toBeGreaterThan(0);
    expect(problems.join('\n')).toMatch(/not a pinned runtime version/);
    expect(problems.join('\n')).toMatch(/placeholder/);
  });

  it('accepts an explicitly pinned runtime version and model revision', async () => {
    const config = parseConfig(pinned(await exampleRaw()));
    expect(pinningProblems(config)).toEqual([]);
  });

  it('rejects the unpinned label used by earlier Ollama runs', async () => {
    const raw = pinned(await exampleRaw());
    const experiments = (raw.experiments as Record<string, unknown>[]).map((e) => ({ ...e, runtimeVersion: 'ollama-local-unpinned' }));
    const config = parseConfig({ ...raw, experiments });
    expect(pinningProblems(config).join('\n')).toMatch(/ollama-local-unpinned/);
  });

  it('refuses a real run with unpinned runtimes before any runtime is called', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pin-'));
    try {
      const file = join(dir, 'config.json');
      await writeFile(file, JSON.stringify(await exampleRaw()));
      const logs: string[] = [];
      const code = await main(['--config', file, '--out', join(dir, 'out')], { log: (m: string) => logs.push(m), fetchFn: fetch });
      expect(code).toBe(1);
      expect(logs.join('\n')).toMatch(/error: experiment .* is not a pinned runtime version/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('keeps dry-run working and reports the pinning warnings', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'pin-'));
    try {
      const file = join(dir, 'config.json');
      await writeFile(file, JSON.stringify(await exampleRaw()));
      const logs: string[] = [];
      const code = await main(['--config', file, '--dry-run'], { log: (m: string) => logs.push(m), fetchFn: fetch });
      expect(code).toBe(0);
      expect(logs.join('\n')).toMatch(/warning: experiment .* is not a pinned runtime version/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
