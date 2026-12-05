/* global ExtensionCommon, ChromeUtils, Components */

/**
 * Privileged bridge to the local Ollama HTTP API.
 *
 * SECURITY:
 * - Only ever talks to 127.0.0.1:11434. Never reads or forwards
 *   attachments, never reads/writes email, never applies tags —
 *   this file is a pure local network bridge.
 * - Never logs the full request prompt or response content, only
 *   sizes, so the same "no email body in logs" rule as the rest
 *   of the add-on holds here too.
 */

// The Experiment API's privileged sandbox does not expose web-platform
// globals like `fetch`/`AbortController`/`setTimeout`/`clearTimeout`
// by default — they must be imported explicitly, unlike a normal
// window/worker global scope.
Components.utils.importGlobalProperties(['fetch', 'AbortController', 'TextDecoder']);

// Timer globals need the system ES module import rather than
// importGlobalProperties, which does not support setTimeout/clearTimeout.
// Thunderbird 128+ ships Timer.sys.mjs for this purpose.
const { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  'resource://gre/modules/Timer.sys.mjs'
);

const OLLAMA_BASE_URL = 'http://127.0.0.1:11434';
const REQUEST_TIMEOUT_MS = 300_000;

function structuredError(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * Upper bound, in bytes, for the HTTP body of one chat response. Larger
 * bodies are rejected while streaming, before they are buffered or parsed.
 */
const MAX_RESPONSE_BYTES = 262144;

function responseTooLargeError() {
  const error = new Error('Ollama response body exceeds the size limit.');
  error.name = 'ResponseBodyTooLargeError';
  return error;
}

/**
 * Reads the response body as text, stopping at `maxBytes`. A declared
 * Content-Length above the limit is rejected before any byte is read.
 */
async function readBoundedText(response, maxBytes) {
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw responseTooLargeError();
  }
  if (!response.body) {
    throw new Error('Ollama response has no body.');
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let received = 0;
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    received += value.byteLength;
    if (received > maxBytes) {
      await reader.cancel();
      throw responseTooLargeError();
    }
    text += decoder.decode(value, { stream: true });
  }
  return text + decoder.decode();
}

function abortedResult(contextSignal) {
  if (contextSignal && contextSignal.aborted) {
    return structuredError(
      'context_closed',
      'The extension context was closed during the request (Conduits IPC channel destroyed).'
    );
  }
  return structuredError(
    'timeout',
    `Ollama did not respond within ${REQUEST_TIMEOUT_MS / 1000} seconds. The model might be loading for the first time.`
  );
}

/**
 * Calls the Ollama chat API with dual-signal cancellation.
 *
 * The timeout covers the whole exchange, including reading the body, so a
 * slow or stalled body cannot hold the request open past REQUEST_TIMEOUT_MS.
 * Error results carry fixed messages and numeric status only: the HTTP body
 * is never read into an error and never interpolated.
 *
 * @param {string} model
 * @param {string} prompt
 * @param {AbortSignal} [contextSignal] - Optional signal from the ExtensionAPI
 *        context. When the Conduits IPC channel is destroyed (e.g., the
 *        background event page is suspended), this signal fires so the fetch
 *        is aborted cleanly instead of letting it complete and then failing
 *        to deliver the response over a closed conduit:
 *
 *          AbortError: Actor 'Conduits' destroyed before query 'RunListener'
 */
async function callOllamaChat(model, prompt, contextSignal) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  // Forward context destruction to the per-request controller.
  if (contextSignal) {
    const onContextAbort = () => controller.abort();
    contextSignal.addEventListener('abort', onContextAbort, { once: true });
  }

  try {
    let response;
    try {
      response = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: [{ role: 'user', content: prompt }],
          format: 'json',
          stream: false,
          options: { temperature: 0.1 },
        }),
        signal: controller.signal,
      });
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return abortedResult(contextSignal);
      }
      return structuredError(
        'connection_error',
        'Could not connect to Ollama at 127.0.0.1:11434. Make sure Ollama is running: ollama serve'
      );
    }

    if (!response.ok) {
      if (response.status === 404) {
        return structuredError('model_not_found', `Model "${model}" was not found in Ollama.`);
      }
      return { ok: false, error: { code: 'http_error', message: 'Ollama returned an HTTP error.', status: response.status } };
    }

    let text;
    try {
      text = await readBoundedText(response, MAX_RESPONSE_BYTES);
    } catch (error) {
      if (error && error.name === 'ResponseBodyTooLargeError') {
        return structuredError('response_too_large', 'Ollama response exceeds the size limit.');
      }
      if (error && error.name === 'AbortError') {
        return abortedResult(contextSignal);
      }
      return structuredError('invalid_response', 'Ollama response body could not be read.');
    }

    let data;
    try {
      data = JSON.parse(text);
    } catch (_e) {
      return structuredError('invalid_response', 'Ollama response was not valid JSON.');
    }

    if (!data || !data.message || typeof data.message.content !== 'string') {
      return structuredError('invalid_response', 'Ollama response contains no message content.');
    }

    return { ok: true, content: data.message.content };
  } finally {
    clearTimeout(timeoutId);
  }
}

var ollamaBridge = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    /**
     * Track every in-flight AbortController so we can abort all pending
     * fetch requests when the extension context is destroyed (event-page
     * suspension, add-on reload, etc.). Without this, a fetch that
     * completes *after* the Conduits IPC channel is torn down would try
     * to send a response through a closed pipe and fail with:
     *
     *   AbortError: Actor 'Conduits' destroyed before query 'RunListener'
     */
    const activeControllers = new Set();

    context.callOnClose({
      close() {
        for (const ctrl of activeControllers) {
          ctrl.abort();
        }
        activeControllers.clear();
      },
    });

    return {
      ollamaBridge: {
        async chat(request) {
          const model = request && request.model;
          const prompt = request && request.prompt;
          if (typeof model !== 'string' || typeof prompt !== 'string') {
            return structuredError('invalid_request', 'chat() requires { model: string, prompt: string }.');
          }

          // Build an AbortController that will be aborted by callOnClose
          // when the extension context is destroyed.
          const controller = new AbortController();
          activeControllers.add(controller);

          try {
            return await callOllamaChat(model, prompt, controller.signal);
          } finally {
            activeControllers.delete(controller);
          }
        },

        async healthCheck() {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 5_000);
            const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`, {
              signal: controller.signal,
            });
            clearTimeout(timeoutId);
            return { reachable: response.ok };
          } catch (_e) {
            return { reachable: false };
          }
        },

        async listModels() {
          try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10_000);
            const response = await fetch(`${OLLAMA_BASE_URL}/api/tags`, {
              signal: controller.signal,
            });
            clearTimeout(timeoutId);
            if (!response.ok) {
              return { ok: false, error: `HTTP ${response.status}` };
            }
            const data = await response.json();
            return { ok: true, models: data.models ?? [] };
          } catch (error) {
            return { ok: false, error: String(error) };
          }
        },
      },
    };
  }
};
