import { DEFAULT_LOCAL_AI_RUNTIME, isLocalAiRuntime, type LocalAiRuntime } from './runtime.js';
import type { LocalAiProvider } from './provider.js';

export interface LocalAiSelectionConfig {
  readonly runtime?: unknown;
}

export type LocalAiProviderRegistry = Readonly<Partial<Record<LocalAiRuntime, LocalAiProvider>>>;

export type LocalAiSelection =
  | { readonly status: 'selected'; readonly provider: LocalAiProvider }
  | { readonly status: 'unavailable'; readonly runtime: LocalAiRuntime | null };

export function selectLocalAiProvider(
  config: LocalAiSelectionConfig,
  registry: LocalAiProviderRegistry
): LocalAiSelection {
  const requested = config.runtime === undefined ? DEFAULT_LOCAL_AI_RUNTIME : config.runtime;
  if (!isLocalAiRuntime(requested)) return { status: 'unavailable', runtime: null };
  const provider = Object.prototype.hasOwnProperty.call(registry, requested)
    ? registry[requested]
    : undefined;
  if (provider === undefined || provider.runtime !== requested) {
    return { status: 'unavailable', runtime: requested };
  }
  return { status: 'selected', provider };
}
