import { assertLoopbackUrl } from '../network';
import { classifyErrorBody, parseJson, requestText } from './http';
import { MAX_OUTPUT_TOKENS, type AdapterOptions, type GenerateOutcome, type GenerateRequest, type ProbeResult, type RuntimeAdapter } from './runtime-adapter';

const PROBE_TIMEOUT_MS = 5000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function createOllamaAdapter(options: AdapterOptions): RuntimeAdapter {
  const origin = assertLoopbackUrl(options.baseUrl).origin;
  const now = options.now ?? (() => performance.now());
  const { fetchFn } = options;

  return {
    kind: 'ollama',

    async probe(signal): Promise<ProbeResult> {
      const result = await requestText(fetchFn, 'GET', `${origin}/api/version`, undefined, signal, PROBE_TIMEOUT_MS);
      if (result.kind !== 'response' || result.status < 200 || result.status > 299) return { reachable: false, version: null };
      const body = parseJson(result.text);
      return { reachable: true, version: isRecord(body) && typeof body.version === 'string' ? body.version : null };
    },

    async generate(request: GenerateRequest, signal): Promise<GenerateOutcome> {
      const start = now();
      const result = await requestText(
        fetchFn,
        'POST',
        `${origin}/api/generate`,
        {
          model: request.model,
          prompt: request.prompt,
          stream: false,
          format: 'json',
          options: { num_ctx: request.contextTokens, num_predict: MAX_OUTPUT_TOKENS, seed: request.seed, temperature: 0 },
        },
        signal,
        request.timeoutMs
      );
      const latencyMs = now() - start;
      if (result.kind === 'failure') return { ok: false, code: result.code, latencyMs };
      if (result.status < 200 || result.status > 299) {
        return { ok: false, ...classifyErrorBody(result.status, result.text), latencyMs };
      }
      const body = parseJson(result.text);
      if (!isRecord(body) || typeof body.response !== 'string') return { ok: false, code: 'invalid_response', latencyMs };
      if (body.done_reason === 'length') return { ok: false, code: 'truncated_output', latencyMs };
      if (body.response.trim() === '') return { ok: false, code: 'empty_output', latencyMs };
      return { ok: true, text: body.response, latencyMs };
    },

    async unload(model, signal): Promise<boolean> {
      const result = await requestText(fetchFn, 'POST', `${origin}/api/generate`, { model, keep_alive: 0 }, signal, PROBE_TIMEOUT_MS);
      return result.kind === 'response' && result.status >= 200 && result.status <= 299;
    },
  };
}
