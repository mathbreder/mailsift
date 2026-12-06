export const LOCAL_AI_RUNTIMES = ['ollama', 'llamacpp'] as const;

export type LocalAiRuntime = (typeof LOCAL_AI_RUNTIMES)[number];

export function isLocalAiRuntime(value: unknown): value is LocalAiRuntime {
  return typeof value === 'string' && (LOCAL_AI_RUNTIMES as readonly string[]).includes(value);
}

export const DEFAULT_LOCAL_AI_RUNTIME: LocalAiRuntime = 'ollama';
