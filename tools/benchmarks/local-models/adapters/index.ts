import { createLlamaCppAdapter } from './llamacpp-adapter';
import { createOllamaAdapter } from './ollama-adapter';
import type { AdapterOptions, RuntimeAdapter } from './runtime-adapter';

export function createAdapter(runtime: 'ollama' | 'llamacpp', options: AdapterOptions): RuntimeAdapter {
  return runtime === 'ollama' ? createOllamaAdapter(options) : createLlamaCppAdapter(options);
}
