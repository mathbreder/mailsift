import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

export interface MemorySample {
  readonly takenAtMs: number;
  readonly ramMiB: number | null;
  readonly vramMiB: number | null;
  readonly oomKillCount: number | null;
}

export interface MemorySampler {
  sample(): Promise<MemorySample | null>;
}

async function readNumber(path: string): Promise<number | null> {
  try {
    const text = (await readFile(path, 'utf8')).trim();
    return /^\d+$/.test(text) ? Number(text) : null;
  } catch {
    return null;
  }
}

async function readOomKill(dir: string): Promise<number | null> {
  try {
    const text = await readFile(join(dir, 'memory.events'), 'utf8');
    const match = /^oom_kill\s+(\d+)$/m.exec(text);
    return match === null ? null : Number(match[1]);
  } catch {
    return null;
  }
}

/**
 * Cgroup v2 sampler for the runtime's own cgroup. Reports null when the
 * cgroup is unreadable. VRAM is always null here: GPU telemetry is a separate,
 * pending sampler.
 */
export function createCgroupSampler(options: { dir: string; now: () => number }): MemorySampler {
  return {
    async sample() {
      const current = await readNumber(join(options.dir, 'memory.current'));
      if (current === null) return null;
      return {
        takenAtMs: options.now(),
        ramMiB: Math.round(current / (1024 * 1024)),
        vramMiB: null,
        oomKillCount: await readOomKill(options.dir),
      };
    },
  };
}

/**
 * Effective cgroup memory.max in MiB, or null when unlimited ("max") or
 * unreadable.
 */
export function createCgroupLimitProbe(dir: string): () => Promise<number | null> {
  return async () => {
    const bytes = await readNumber(join(dir, 'memory.max'));
    return bytes === null ? null : Math.round(bytes / (1024 * 1024));
  };
}
