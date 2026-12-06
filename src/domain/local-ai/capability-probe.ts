import { NO_LOCAL_AI_CAPABILITIES, type LocalAiCapabilities } from './provider.js';

export interface LocalAiModelListing {
  readonly models: readonly {
    readonly id: string;
    readonly capabilities?: readonly string[];
  }[];
}

export type LocalAiProbeResult =
  | { readonly status: 'ok'; readonly capabilities: LocalAiCapabilities }
  | { readonly status: 'invalid' };

const MAX_MODELS = 1000;
const MAX_CAPABILITIES_PER_MODEL = 64;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function probeLocalAiCapabilities(listing: unknown, modelId: string): LocalAiProbeResult {
  if (!isRecord(listing) || !Array.isArray(listing.models) || listing.models.length > MAX_MODELS) {
    return { status: 'invalid' };
  }
  let found: Record<string, unknown> | null = null;
  for (const entry of listing.models as unknown[]) {
    if (!isRecord(entry) || typeof entry.id !== 'string' || entry.id.length === 0) {
      return { status: 'invalid' };
    }
    if (entry.capabilities !== undefined) {
      if (
        !Array.isArray(entry.capabilities) ||
        entry.capabilities.length > MAX_CAPABILITIES_PER_MODEL ||
        entry.capabilities.some((c: unknown) => typeof c !== 'string')
      ) {
        return { status: 'invalid' };
      }
    }
    if (entry.id === modelId && found === null) found = entry;
  }
  if (found === null) return { status: 'ok', capabilities: NO_LOCAL_AI_CAPABILITIES };

  const declared = found.capabilities as readonly string[] | undefined;
  if (declared === undefined) {
    return {
      status: 'ok',
      capabilities: { text: true, vision: false, structuredOutput: false },
    };
  }
  return {
    status: 'ok',
    capabilities: {
      text: declared.includes('completion'),
      vision: declared.includes('vision'),
      structuredOutput: declared.includes('structured_output'),
    },
  };
}
