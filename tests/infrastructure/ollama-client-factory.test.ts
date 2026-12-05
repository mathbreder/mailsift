import { describe, expect, it } from 'vitest';
import { createOllamaClient } from '../../src/infrastructure/ollama/ollama-client-factory';
import { ExperimentOllamaClient } from '../../src/infrastructure/ollama/experiment-ollama-client';
import { GenericOpenAIClient } from '../../src/infrastructure/ollama/generic-openai-client';
import { DEFAULT_SETTINGS } from '../../src/infrastructure/settings/settings';

describe('createOllamaClient', () => {
  it('uses the Experiment API bridge for the ollama provider', () => {
    expect(createOllamaClient({ ...DEFAULT_SETTINGS, provider: 'ollama' })).toBeInstanceOf(
      ExperimentOllamaClient
    );
  });

  it('uses the OpenAI-compatible client for openrouter and deepseek', () => {
    expect(
      createOllamaClient({ ...DEFAULT_SETTINGS, provider: 'openrouter', apiKey: 'k' })
    ).toBeInstanceOf(GenericOpenAIClient);
    expect(
      createOllamaClient({ ...DEFAULT_SETTINGS, provider: 'deepseek', apiKey: 'k' })
    ).toBeInstanceOf(GenericOpenAIClient);
  });
});
