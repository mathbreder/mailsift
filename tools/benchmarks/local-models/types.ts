export type RuntimeKind = 'ollama' | 'llamacpp';

export type ScenarioStatus =
  | 'pass_within_budget'
  | 'over_budget'
  | 'ram_oom'
  | 'gpu_oom'
  | 'timeout'
  | 'unsupported'
  | 'unverified'
  | 'not_run';

export type RamMethod = 'cgroup' | 'docker' | 'wsl2' | 'vm' | 'job-object' | 'none';
export type VramMethod = 'fit-margin' | 'gpu-overhead' | 'n-gpu-layers' | 'cpu-only' | 'none';
export type SettingsMode = 'fixed' | 'tuned';
export type Enforcement = 'enforced' | 'simulated' | 'unrestricted';
export type FitState = 'within_budget' | 'over_budget' | 'unknown' | 'not_applicable';
export type ColdMethod = 'first_request_unverified' | 'unload_between_trials' | 'after_warmup';

export interface MemoryProfile {
  readonly id: string;
  readonly ramCapMiB: number | null;
  readonly vramBudgetMiB: number | null;
  readonly ramMethod: RamMethod;
  readonly vramMethod: VramMethod;
  readonly swapDisabled: boolean;
  readonly settings: SettingsMode;
}

export interface ModelSpec {
  readonly name: string;
  readonly revision: string;
  readonly quantization: string;
  readonly contextTokens: number;
}

export interface Gates {
  readonly minSchemaValidRate: number;
  readonly maxFailureRate: number;
  readonly maxP95Ms: number | null;
}

export interface Experiment {
  readonly id: string;
  readonly runtime: RuntimeKind;
  readonly baseUrl: string;
  readonly runtimeVersion: string;
  readonly model: ModelSpec;
  readonly profile: string;
  readonly repetitions: number;
  readonly requestsPerTrial: number;
  readonly timeoutMs: number;
  readonly maxRetries: number;
  readonly headroomMiB: number;
  readonly seed: number;
  readonly staleSampleMs: number;
  readonly unloadBetweenTrials: boolean;
  readonly explanations: boolean;
  readonly gates: Gates;
}

export interface HardwareInfo {
  readonly cpuModel: string | null;
  readonly logicalCpus: number | null;
  readonly totalMemoryMiB: number | null;
  readonly platform: string | null;
  readonly gpuModel: string | null;
  readonly gpuDedicatedVramMiB: number | null;
  readonly driverVersion: string | null;
}

export interface QuickSettings {
  readonly fixtureCount: 3 | 4 | 5;
  readonly totalTimeLimitSec: number;
  readonly warmup: boolean;
  readonly reuseFrom: string | null;
}

export interface BenchmarkConfig {
  readonly schemaVersion: 1;
  readonly campaign: string;
  readonly hardware: Partial<HardwareInfo>;
  readonly profiles: readonly MemoryProfile[];
  readonly experiments: readonly Experiment[];
  readonly quick: QuickSettings | null;
}

export interface Scenario {
  readonly experiment: Experiment;
  readonly profile: MemoryProfile;
}
