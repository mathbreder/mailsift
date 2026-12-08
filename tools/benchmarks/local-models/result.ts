import type { ColdMethod, Enforcement, FitState, Scenario, ScenarioStatus } from './types';

export interface ScenarioResult {
  experimentId: string;
  runtime: string;
  runtimeVersion: string;
  observedRuntimeVersion: string | null;
  modelId: string;
  modelRevision: string;
  quantization: string;
  contextTokens: number;
  seed: number;
  profileId: string;
  settings: string;
  ramCapMiB: number | null;
  vramBudgetMiB: number | null;
  ramMethod: string;
  vramMethod: string;
  swapDisabled: boolean;
  ramEnforcement: Enforcement;
  vramEnforcement: Enforcement;
  budgetLabel: 'ENFORCED' | 'SIMULATED' | 'UNRESTRICTED';
  status: ScenarioStatus;
  statusReason: string;
  fit: FitState;
  coldMethod: ColdMethod;
  repetitions: number;
  requests: number;
  successes: number;
  /** Correct category responses, always a subset of `successes`. */
  correctResponses: number;
  /** Schema-conformant responses, with `successes` as the denominator. */
  schemaValidResponses: number;
  /** Count of failures, with `requests` as the denominator. */
  failedRequests: number;
  retries: number;
  failureRate: number | null;
  failureRateDenominator: number;
  schemaValidRate: number | null;
  schemaValidDenominator: number;
  /** Accuracy among responses that contained content (`correctResponses / successes`). */
  accuracy: number | null;
  accuracyDenominator: number;
  /** Accuracy over every completed request; failures count as incorrect. */
  accuracyAllRequests: number | null;
  accuracyAllRequestsDenominator: number;
  explanationsEvaluated: number | null;
  jsonValidRate: number | null;
  schemaConformRate: number | null;
  ungroundedClaimRate: number | null;
  groundedRate: number | null;
  invalidComplementRejectionRate: number | null;
  validComplementAcceptanceRate: number | null;
  consistencyRate: number | null;
  coldP50Ms: number | null;
  coldP95Ms: number | null;
  warmP50Ms: number | null;
  warmP95Ms: number | null;
  peakRamMiB: number | null;
  peakVramMiB: number | null;
  headroomMiB: number;
  terminationCause: string | null;
  staleSamples: number;
  startedAt: string | null;
  finishedAt: string | null;
  fixtureCount: number | null;
  /** Number of distinct fixtures that produced a completed measured request. */
  distinctFixturesUsed: number;
  warmup: boolean;
  reusedFrom: string | null;
}

export function budgetLabelFor(ram: Enforcement, vram: Enforcement): ScenarioResult['budgetLabel'] {
  if (ram === 'simulated' || vram === 'simulated') return 'SIMULATED';
  if (ram === 'enforced') return 'ENFORCED';
  return 'UNRESTRICTED';
}

export function makeEmptyResult(scenario: Scenario, status: ScenarioStatus, statusReason: string): ScenarioResult {
  const { experiment: e, profile: p } = scenario;
  const ramEnforcement: Enforcement = p.ramCapMiB === null ? 'unrestricted' : 'simulated';
  const vramEnforcement: Enforcement = p.vramBudgetMiB === null ? 'unrestricted' : 'simulated';
  return {
    experimentId: e.id,
    runtime: e.runtime,
    runtimeVersion: e.runtimeVersion,
    observedRuntimeVersion: null,
    modelId: e.model.name,
    modelRevision: e.model.revision,
    quantization: e.model.quantization,
    contextTokens: e.model.contextTokens,
    seed: e.seed,
    profileId: p.id,
    settings: p.settings,
    ramCapMiB: p.ramCapMiB,
    vramBudgetMiB: p.vramBudgetMiB,
    ramMethod: p.ramMethod,
    vramMethod: p.vramMethod,
    swapDisabled: p.swapDisabled,
    ramEnforcement,
    vramEnforcement,
    budgetLabel: budgetLabelFor(ramEnforcement, vramEnforcement),
    status,
    statusReason,
    fit: 'unknown',
    coldMethod: 'first_request_unverified',
    fixtureCount: null,
    warmup: false,
    reusedFrom: null,
    repetitions: e.repetitions,
    requests: 0,
    successes: 0,
    correctResponses: 0,
    schemaValidResponses: 0,
    failedRequests: 0,
    retries: 0,
    failureRate: null,
    failureRateDenominator: 0,
    schemaValidRate: null,
    schemaValidDenominator: 0,
    accuracy: null,
    accuracyDenominator: 0,
    accuracyAllRequests: null,
    accuracyAllRequestsDenominator: 0,
    explanationsEvaluated: null,
    jsonValidRate: null,
    schemaConformRate: null,
    ungroundedClaimRate: null,
    groundedRate: null,
    invalidComplementRejectionRate: null,
    validComplementAcceptanceRate: null,
    consistencyRate: null,
    coldP50Ms: null,
    coldP95Ms: null,
    warmP50Ms: null,
    warmP95Ms: null,
    peakRamMiB: null,
    peakVramMiB: null,
    headroomMiB: e.headroomMiB,
    terminationCause: null,
    staleSamples: 0,
    startedAt: null,
    finishedAt: null,
    distinctFixturesUsed: 0,
  };
}
