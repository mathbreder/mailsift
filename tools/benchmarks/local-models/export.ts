import type { ScenarioResult } from './result';
import type { HardwareInfo } from './types';

export const EXPORT_SCHEMA_VERSION = 2;

const FORBIDDEN_KEY = /(prompt|rawresponse|^response|body|subject|apikey|api_key|secret|password|authorization|credential|bearer|^text$|^content$)/i;
const SECRET_VALUE = [/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/, /\bsk-[A-Za-z0-9]{16,}/, /[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/];
const MAX_STRING = 200;

export class UnsanitizedExportError extends Error {
  constructor(reason: string) {
    super(`Refusing to persist unsanitized data: ${reason}`);
    this.name = 'UnsanitizedExportError';
  }
}

/**
 * Fail-closed guard run before any file is written: no prompt, response,
 * body, subject or credential-like key, no secret-looking value, and no long
 * free text that could carry mail content.
 */
export function assertSanitized(value: unknown, path = '$'): void {
  if (typeof value === 'string') {
    if (value.length > MAX_STRING) throw new UnsanitizedExportError(`${path} is too long`);
    if (SECRET_VALUE.some((re) => re.test(value))) throw new UnsanitizedExportError(`${path} looks like a credential`);
  } else if (Array.isArray(value)) {
    value.forEach((item, i) => assertSanitized(item, `${path}[${i}]`));
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, child] of Object.entries(value)) {
      if (FORBIDDEN_KEY.test(key)) throw new UnsanitizedExportError(`${path}.${key} is a forbidden key`);
      assertSanitized(child, `${path}.${key}`);
    }
  }
}

export interface ExportMeta {
  readonly hardware: HardwareInfo;
  readonly date: string;
  readonly campaign?: string;
  readonly toolVersion?: string;
}

export interface ExportDocument {
  readonly schemaVersion: number;
  readonly kind: 'mailsift-local-model-benchmark';
  readonly toolVersion: string;
  readonly campaign: string;
  readonly date: string;
  readonly hardware: HardwareInfo;
  readonly realMeasurements: 'pending' | 'recorded';
  readonly results: readonly ScenarioResult[];
}

export function buildExport(results: readonly ScenarioResult[], meta: ExportMeta): ExportDocument {
  const ran = results.some((r) => r.requests > 0);
  const doc: ExportDocument = {
    schemaVersion: EXPORT_SCHEMA_VERSION,
    kind: 'mailsift-local-model-benchmark',
    toolVersion: meta.toolVersion ?? '1',
    campaign: meta.campaign ?? '',
    date: meta.date,
    hardware: meta.hardware,
    realMeasurements: ran ? 'recorded' : 'pending',
    results,
  };
  assertSanitized(doc);
  return doc;
}

export function toJson(doc: ExportDocument): string {
  assertSanitized(doc);
  return `${JSON.stringify(doc, null, 2)}\n`;
}

export const CSV_COLUMNS = [
  'schemaVersion', 'date', 'hardwareCpu', 'hardwareTotalMemoryMiB', 'hardwareGpu',
  'experimentId', 'runtime', 'runtimeVersion', 'observedRuntimeVersion', 'modelId', 'modelRevision', 'quantization', 'contextTokens', 'seed',
  'profileId', 'settings', 'ramCapMiB', 'vramBudgetMiB', 'ramMethod', 'vramMethod', 'ramEnforcement', 'vramEnforcement', 'budgetLabel',
  'status', 'statusReason', 'fit', 'coldMethod', 'repetitions', 'requests', 'successes', 'correctResponses', 'schemaValidResponses', 'failedRequests', 'retries',
  'failureRate', 'failureRateDenominator', 'schemaValidRate', 'schemaValidDenominator', 'accuracy', 'accuracyDenominator', 'accuracyAllRequests', 'accuracyAllRequestsDenominator',
  'explanationsEvaluated', 'jsonValidRate', 'schemaConformRate', 'ungroundedClaimRate', 'groundedRate', 'invalidComplementRejectionRate', 'validComplementAcceptanceRate', 'consistencyRate',
  'coldP50Ms', 'coldP95Ms', 'warmP50Ms', 'warmP95Ms', 'peakRamMiB', 'peakVramMiB', 'headroomMiB', 'terminationCause', 'staleSamples',
  'fixtureCount', 'distinctFixturesUsed', 'warmup', 'reusedFrom',
] as const;

function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  let text = String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv(doc: ExportDocument): string {
  const rows = doc.results.map((r) => {
    const flat: Record<string, unknown> = {
      ...r,
      schemaVersion: doc.schemaVersion,
      date: doc.date,
      hardwareCpu: doc.hardware.cpuModel,
      hardwareTotalMemoryMiB: doc.hardware.totalMemoryMiB,
      hardwareGpu: doc.hardware.gpuModel,
    };
    return CSV_COLUMNS.map((c) => cell(flat[c])).join(',');
  });
  return `${[CSV_COLUMNS.join(','), ...rows].join('\n')}\n`;
}
