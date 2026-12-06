import { describe, expect, it } from 'vitest';
import { readFile, mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parseConfig } from '../../../tools/benchmarks/local-models/config';
import { createCgroupLimitProbe } from '../../../tools/benchmarks/local-models/cgroup-sampler';

describe('shipped example config', () => {
  it('parses and uses loopback endpoints only', async () => {
    const raw = JSON.parse(await readFile('tools/benchmarks/local-models/example-config.json', 'utf8'));
    const cfg = parseConfig(raw);
    expect(cfg.experiments.every((e) => /^http:\/\/127\.0\.0\.1:/.test(e.baseUrl))).toBe(true);
  });
});

describe('cgroup limit probe', () => {
  it('reads MiB, and returns null for max or missing', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'cgl-'));
    try {
      await writeFile(join(dir, 'memory.max'), String(8192 * 1024 * 1024));
      expect(await createCgroupLimitProbe(dir)()).toBe(8192);
      await writeFile(join(dir, 'memory.max'), 'max\n');
      expect(await createCgroupLimitProbe(dir)()).toBeNull();
      expect(await createCgroupLimitProbe(join(dir, 'nope'))()).toBeNull();
    } finally { await rm(dir, { recursive: true, force: true }); }
  });
});
