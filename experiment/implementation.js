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
Components.utils.importGlobalProperties(['fetch', 'AbortController']);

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

async function callOllamaChat(model, prompt) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  let response;
  try {
    response = await fetch(`${OLLAMA_BASE_URL}/api/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        stream: false,
        options: { temperature: 0.1 },
      }),
      signal: controller.signal,
    });
  } catch (error) {
    if (error && error.name === 'AbortError') {
      return structuredError(
        'timeout',
        `Ollama did not respond within ${REQUEST_TIMEOUT_MS / 1000} seconds. The model might be loading for the first time.`
      );
    }
    return structuredError(
      'connection_error',
      'Could not connect to Ollama at 127.0.0.1:11434. Make sure Ollama is running: ollama serve'
    );
  } finally {
    clearTimeout(timeoutId);
  }

  if (!response.ok) {
    if (response.status === 404) {
      return structuredError('model_not_found', `Model "${model}" was not found in Ollama.`);
    }
    let detail = 'no details';
    try {
      detail = await response.text();
    } catch (_e) {
      // ignore — keep default detail text
    }
    return structuredError('http_error', `Ollama returned HTTP ${response.status}: ${detail}`);
  }

  let data;
  try {
    data = await response.json();
  } catch (_e) {
    return structuredError('invalid_response', 'Ollama response was not valid JSON.');
  }

  if (!data || !data.message || typeof data.message.content !== 'string') {
    return structuredError('invalid_response', 'Ollama response contains no message content.');
  }

  return { ok: true, content: data.message.content };
}

var ollamaBridge = class extends ExtensionCommon.ExtensionAPI {
  getAPI(_context) {
    return {
      ollamaBridge: {
        async chat(request) {
          const model = request && request.model;
          const prompt = request && request.prompt;
          if (typeof model !== 'string' || typeof prompt !== 'string') {
            return structuredError('invalid_request', 'chat() requires { model: string, prompt: string }.');
          }
          return callOllamaChat(model, prompt);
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
      },
    };
  }
};
