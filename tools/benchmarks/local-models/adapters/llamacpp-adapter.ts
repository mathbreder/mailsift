import { assertLoopbackUrl } from '../network';
import { classifyErrorBody, parseJson, requestText } from './http';
import { MAX_OUTPUT_TOKENS, type AdapterOptions, type GenerateOutcome, type GenerateRequest, type ProbeResult, type RuntimeAdapter } from './runtime-adapter';

const PROBE_TIMEOUT_MS = 5000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * llama-server adapter. The context size is fixed at server launch, so the
 * request carries none. There is deliberately no unload: the only way to free
 * a llama-server model is to restart it, which this harness never does.
 */
export function createLlamaCppAdapter(options: AdapterOptions): RuntimeAdapter {
  const origin = assertLoopbackUrl(options.baseUrl).origin;
  const now = options.now ?? (() => performance.now());
  const { fetchFn } = options;

  return {
    kind: 'llamacpp',

    async probe(signal): Promise<ProbeResult> {
      const health = await requestText(fetchFn, 'GET', `${origin}/health`, undefined, signal, PROBE_TIMEOUT_MS);
      if (health.kind !== 'response' || health.status < 200 || health.status > 299) return { reachable: false, version: null };
      const props = await requestText(fetchFn, 'GET', `${origin}/props`, undefined, signal, PROBE_TIMEOUT_MS);
      let version: string | null = null;
      if (props.kind === 'response' && props.status >= 200 && props.status <= 299) {
        const body = parseJson(props.text);
        if (isRecord(body) && typeof body.build_info === 'string') version = body.build_info;
      }
      return { reachable: true, version };
    },

    async generate(request: GenerateRequest, signal): Promise<GenerateOutcome> {
      const start = now();
      const result = await requestText(
        fetchFn,
        'POST',
        `${origin}/v1/chat/completions`,
        {
          model: request.model,
          messages: [{ role: 'user', content: request.prompt }],
          temperature: 0,
          seed: request.seed,
          stream: false,
          max_tokens: MAX_OUTPUT_TOKENS,
          response_format: { type: 'json_object' },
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
      const choices = isRecord(body) && Array.isArray(body.choices) ? body.choices : [];
      const first: unknown = choices[0];
      const message = isRecord(first) && isRecord(first.message) ? first.message : null;
      if (message === null || typeof message.content !== 'string') return { ok: false, code: 'invalid_response', latencyMs };
      if (isRecord(first) && first.finish_reason === 'length') return { ok: false, code: 'truncated_output', latencyMs };
      if (message.content.trim() === '') return { ok: false, code: 'empty_output', latencyMs };
      return { ok: true, text: message.content, latencyMs };
    },
  };
}
