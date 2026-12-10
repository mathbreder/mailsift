import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExperimentOllamaClient } from '../../src/infrastructure/ollama/experiment-ollama-client';
import {
  AiTransportError,
  OllamaConnectionError,
  OllamaModelNotFoundError,
} from '../../src/shared/errors';

const CANARY = 'SYNTHETIC-CANARY-EXP-4E11';

afterEach(() => {
  vi.unstubAllGlobals();
});

function bridgeReturns(response: unknown) {
  vi.stubGlobal('browser', { ollamaBridge: { chat: vi.fn(async () => response) } });
}

async function failureFor(response: unknown): Promise<Error> {
  bridgeReturns(response);
  const result = await new ExperimentOllamaClient().chat({ model: 'synthetic-model', prompt: 'p' });
  if (result.success) {
    throw new Error('expected a failure');
  }
  return result.error;
}

describe('ExperimentOllamaClient: bridge codes map to typed errors', () => {
  it('maps connection_error to OllamaConnectionError (retained connection behavior)', async () => {
    expect(await failureFor({ ok: false, error: { code: 'connection_error', message: '' } })).toBeInstanceOf(
      OllamaConnectionError
    );
  });

  it('maps model_not_found to OllamaModelNotFoundError carrying the configured model', async () => {
    const error = await failureFor({ ok: false, error: { code: 'model_not_found', message: '' } });
    expect(error).toBeInstanceOf(OllamaModelNotFoundError);
    expect(error.message).toContain('synthetic-model');
  });

  it('maps http_error to AiTransportError with the numeric status', async () => {
    const error = await failureFor({ ok: false, error: { code: 'http_error', message: '', status: 503 } });
    expect(error).toBeInstanceOf(AiTransportError);
    expect(error).toMatchObject({ code: 'HTTP_ERROR', status: 503 });
    expect(error.message).toBe('Ollama returned HTTP 503.');
  });

  it('maps timeout and context_closed to TIMEOUT and CANCELLED', async () => {
    expect(await failureFor({ ok: false, error: { code: 'timeout', message: '' } })).toMatchObject({
      code: 'TIMEOUT',
    });
    expect(await failureFor({ ok: false, error: { code: 'context_closed', message: '' } })).toMatchObject({
      code: 'CANCELLED',
    });
  });

  it('maps response_too_large to RESPONSE_TOO_LARGE', async () => {
    expect(await failureFor({ ok: false, error: { code: 'response_too_large', message: '' } })).toMatchObject({
      code: 'RESPONSE_TOO_LARGE',
    });
  });

  it('maps unknown codes to TRANSPORT_INVALID', async () => {
    expect(await failureFor({ ok: false, error: { code: 'something_new', message: '' } })).toMatchObject({
      code: 'TRANSPORT_INVALID',
    });
  });
});

describe('ExperimentOllamaClient: bridge free text is never forwarded', () => {
  it('does not forward a canary placed in the bridge error message', async () => {
    const error = await failureFor({
      ok: false,
      error: { code: 'http_error', message: `Ollama returned HTTP 500: ${CANARY}`, status: 500 },
    });
    expect(error.message).not.toContain(CANARY);
  });

  it('does not forward an unknown-code message containing the canary', async () => {
    const error = await failureFor({ ok: false, error: { code: 'other', message: CANARY } });
    expect(error.message).not.toContain(CANARY);
  });

  it('ignores a non-numeric status instead of echoing it', async () => {
    const error = await failureFor({
      ok: false,
      error: { code: 'http_error', message: '', status: CANARY },
    });
    expect(error).toMatchObject({ code: 'HTTP_ERROR', status: undefined });
    expect(error.message).not.toContain(CANARY);
  });
});

describe('ExperimentOllamaClient: policy cancellation', () => {
  it('cancels the bridge request and discards a late successful response', async () => {
    let finish!: (response: unknown) => void;
    let sentRequest: Record<string, unknown> | undefined;
    const chat = vi.fn((request: Record<string, unknown>) => {
      sentRequest = request;
      return new Promise<unknown>((resolve) => { finish = resolve; });
    });
    const cancelRequest = vi.fn(async () => ({ ok: true }));
    vi.stubGlobal('browser', { ollamaBridge: { chat, cancelRequest } });
    vi.stubGlobal('crypto', { randomUUID: () => 'policy-request-123' });

    const controller = new AbortController();
    const pending = new ExperimentOllamaClient().chat({
      model: 'synthetic-model',
      prompt: 'synthetic prompt',
      signal: controller.signal,
    });

    expect(sentRequest).toEqual({ model: 'synthetic-model', prompt: 'synthetic prompt', requestId: 'policy-request-123' });
    expect(sentRequest).not.toHaveProperty('signal');
    controller.abort();
    expect(cancelRequest).toHaveBeenCalledWith('policy-request-123');

    const result = await pending;
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error).toMatchObject({ code: 'CANCELLED' });
      expect(result.error.message).not.toContain(CANARY);
    }
    // The bridge is allowed to settle after cancellation; this must not change
    // the already returned cancelled result.
    finish({ ok: true, content: CANARY });
  });

  it('does not start a bridge request when already aborted', async () => {
    const chat = vi.fn();
    vi.stubGlobal('browser', { ollamaBridge: { chat } });
    const controller = new AbortController();
    controller.abort();

    const result = await new ExperimentOllamaClient().chat({
      model: 'synthetic-model',
      prompt: 'synthetic prompt',
      signal: controller.signal,
    });

    expect(chat).not.toHaveBeenCalled();
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error).toMatchObject({ code: 'CANCELLED' });
  });
});
