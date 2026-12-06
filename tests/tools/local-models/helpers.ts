import type { BenchmarkConfig } from '../../../tools/benchmarks/local-models/types';

export function baseConfig(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    campaign: 'test-campaign',
    profiles: [
      { id: 'cpu-only', ramCapMiB: 8192, vramBudgetMiB: 0, ramMethod: 'cgroup', vramMethod: 'cpu-only', swapDisabled: true, settings: 'fixed' },
      { id: 'vram4', ramCapMiB: 16384, vramBudgetMiB: 4096, ramMethod: 'cgroup', vramMethod: 'fit-margin', swapDisabled: true, settings: 'fixed' },
      { id: 'baseline', ramCapMiB: null, vramBudgetMiB: null, ramMethod: 'none', vramMethod: 'none', swapDisabled: false, settings: 'fixed' },
    ],
    experiments: [
      {
        id: 'llamacpp-q4-cpu',
        runtime: 'llamacpp',
        baseUrl: 'http://127.0.0.1:8080',
        runtimeVersion: 'b9999',
        model: { name: 'model-a', revision: 'sha256:aaaa', quantization: 'Q4_K_M', contextTokens: 4096 },
        profile: 'cpu-only',
        repetitions: 2,
        requestsPerTrial: 3,
        timeoutMs: 5000,
        maxRetries: 1,
        headroomMiB: 512,
        seed: 7,
      },
    ],
  };
}

export function parsedBase(mutate?: (c: Record<string, any>) => void): BenchmarkConfig {
  const c = baseConfig();
  if (mutate) mutate(c);
  return c as unknown as BenchmarkConfig;
}
