import { cpus, platform, release, totalmem } from 'node:os';
import type { BenchmarkConfig, HardwareInfo } from './types';

/**
 * Real host facts from the OS plus GPU facts the operator declared in the
 * config. Anything not known stays null; nothing is guessed.
 */
export function collectHardware(declared: BenchmarkConfig['hardware']): HardwareInfo {
  const cpu = cpus();
  return {
    cpuModel: cpu[0]?.model ?? null,
    logicalCpus: cpu.length > 0 ? cpu.length : null,
    totalMemoryMiB: Math.round(totalmem() / (1024 * 1024)),
    platform: `${platform()} ${release()}`,
    gpuModel: declared.gpuModel ?? null,
    gpuDedicatedVramMiB: declared.gpuDedicatedVramMiB ?? null,
    driverVersion: declared.driverVersion ?? null,
  };
}
