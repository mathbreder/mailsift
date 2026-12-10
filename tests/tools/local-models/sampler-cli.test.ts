import { describe, expect, it } from 'vitest';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createCgroupSampler } from '../../../tools/benchmarks/local-models/cgroup-sampler';
import { parseArgs, main } from '../../../tools/benchmarks/local-models/cli';
import { baseConfig } from './helpers';

describe('cgroup sampler', () => {
  it('reads memory.current and oom_kill from a cgroup directory', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cg-'));
    try {
      await writeFile(join(dir, 'memory.current'), String(512 * 1024 * 1024) + '\n');
      await writeFile(join(dir, 'memory.events'), 'low 0\nhigh 0\nmax 3\noom 2\noom_kill 1\n');
      const s = await createCgroupSampler({ dir, now: () => 42 }).sample();
      expect(s).toEqual({ takenAtMs: 42, ramMiB: 512, vramMiB: null, oomKillCount: 1 });
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
  it('returns null when the cgroup is unavailable instead of inventing values', async () => {
    expect(await createCgroupSampler({ dir: join(tmpdir(), 'does-not-exist-xyz'), now: () => 1 }).sample()).toBeNull();
  });
  it('treats unparsable content as unavailable', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cg-'));
    try {
      await writeFile(join(dir, 'memory.current'), 'abc');
      expect(await createCgroupSampler({ dir, now: () => 1 }).sample()).toBeNull();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});

describe('cli', () => {
  it('parses flags and rejects unknown ones', () => {
    expect(parseArgs(['--config', 'a.json', '--out', 'o', '--resume', '--dry-run'])).toMatchObject({ config: 'a.json', out: 'o', resume: true, dryRun: true });
    expect(() => parseArgs(['--bogus'])).toThrow();
    expect(() => parseArgs(['--config'])).toThrow();
    expect(() => parseArgs([])).toThrow(/--config/);
  });

  it('dry run validates and lists the plan without network access', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cli-'));
    try {
      const file = join(dir, 'cfg.json');
      await writeFile(file, JSON.stringify(baseConfig()));
      const lines: string[] = [];
      const code = await main(['--config', file, '--dry-run'], { log: (l) => lines.push(l), fetchFn: (() => { throw new Error('network'); }) as unknown as typeof fetch });
      expect(code).toBe(0);
      expect(lines.join('\n')).toContain('llamacpp-q4-cpu');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('exits 2 and writes not_run results when the runtime is absent', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cli-'));
    try {
      const file = join(dir, 'cfg.json');
      await writeFile(file, JSON.stringify(baseConfig()));
      const lines: string[] = [];
      const code = await main(['--config', file, '--out', dir], { log: (l) => lines.push(l), fetchFn: (async () => { throw new TypeError('refused'); }) as unknown as typeof fetch });
      expect(code).toBe(2);
      const { readFile } = await import('node:fs/promises');
      const doc = JSON.parse(await readFile(join(dir, 'results.json'), 'utf8'));
      expect(doc.results[0].status).toBe('not_run');
      expect(doc.realMeasurements).toBe('pending');
      expect((await readFile(join(dir, 'results.csv'), 'utf8')).split('\n')[0]).toContain('status');
    } finally { await rm(dir, { recursive: true, force: true }); }
  });

  it('exits 1 on invalid config', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cli-'));
    try {
      const file = join(dir, 'cfg.json');
      await writeFile(file, '{bad');
      expect(await main(['--config', file, '--dry-run'], { log: () => undefined, fetchFn: fetch })).toBe(1);
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
