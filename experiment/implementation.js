/* global ExtensionCommon, ChromeUtils, Components */

/**
 * Privileged bridge to the local runtime HTTP APIs (Ollama, llama.cpp).
 *
 * SECURITY:
 * - Not a generic fetch. Every request is built from a fixed route table
 *   (runtime + route id). No URL, path, header or option from a caller is
 *   ever forwarded.
 * - The endpoint is a trusted loopback configuration: literal 127.0.0.1 or
 *   localhost, numeric port, no credentials, no path, query or fragment.
 *   Each runtime has its own route allowlist and default port.
 * - redirect is always 'error'. Request and response bodies are bounded and
 *   the timeout covers the body read. Context destruction aborts every
 *   in-flight request.
 * - Media is rejected: only text requests ({ model, prompt } plus lifecycle
 *   fields) are accepted. llama.cpp operations return the bounded response
 *   text and the adapter parses the envelope.
 * - Never reads or forwards attachments, never reads/writes email, never
 *   applies tags. Never logs prompt or response content.
 */

Components.utils.importGlobalProperties(['fetch', 'AbortController', 'TextDecoder']);

const { setTimeout, clearTimeout } = ChromeUtils.importESModule(
  'resource://gre/modules/Timer.sys.mjs'
);

const REQUEST_TIMEOUT_MS = 300_000;
const HEALTH_TIMEOUT_MS = 5_000;
const MODELS_TIMEOUT_MS = 10_000;
const MAX_REQUEST_BYTES = 262144;
const MAX_RESPONSE_BYTES = 262144;
const MAX_MODEL_NAME_LENGTH = 200;
const MIN_PORT = 1024;
const MAX_PORT = 65535;
const ALLOWED_HOSTS = Object.freeze(['127.0.0.1', 'localhost']);
const ENDPOINT_PATTERN = /^http:\/\/(127\.0\.0\.1|localhost)(?::(\d{1,5}))?\/?$/;
const MEDIA_KEY_PATTERN = /image|media|file|path|url|uri|attachment|audio|video/i;
const CHAT_REQUEST_KEYS = Object.freeze(['model', 'prompt', 'baseUrl', 'requestId']);
const LLAMACPP_CHAT_REQUEST_KEYS = Object.freeze(['model', 'prompt', 'baseUrl', 'timeoutMs', 'requestId']);
const LLAMACPP_PROBE_KEYS = Object.freeze(['baseUrl', 'requestId']);
const MIN_TIMEOUT_MS = 1000;
const REQUEST_ID_PATTERN = /^[A-Za-z0-9_-]{8,64}$/;

const RUNTIMES = Object.freeze({
  ollama: Object.freeze({
    defaultPort: 11434,
    routes: Object.freeze({
      chat: Object.freeze({ method: 'POST', path: '/api/chat' }),
      health: Object.freeze({ method: 'GET', path: '/api/tags' }),
      models: Object.freeze({ method: 'GET', path: '/api/tags' }),
    }),
  }),
  llamacpp: Object.freeze({
    defaultPort: 8080,
    routes: Object.freeze({
      chat: Object.freeze({ method: 'POST', path: '/v1/chat/completions' }),
      health: Object.freeze({ method: 'GET', path: '/health' }),
      models: Object.freeze({ method: 'GET', path: '/v1/models' }),
    }),
  }),
});

function structuredError(code, message) {
  return { ok: false, error: { code, message } };
}

/**
 * Resolves a trusted loopback endpoint for a runtime. Returns the origin
 * (scheme, literal host and port only) or a structured error.
 */
function resolveEndpoint(runtime, baseUrl) {
  if (!Object.prototype.hasOwnProperty.call(RUNTIMES, runtime)) {
    return structuredError('invalid_request', 'Unknown local runtime.');
  }
  const config = RUNTIMES[runtime];
  if (baseUrl === undefined || baseUrl === null) {
    return { ok: true, origin: `http://127.0.0.1:${config.defaultPort}` };
  }
  if (typeof baseUrl !== 'string' || baseUrl.length === 0 || baseUrl.length > 64) {
    return structuredError('endpoint_rejected', 'Endpoint is not a trusted local address.');
  }
  const match = ENDPOINT_PATTERN.exec(baseUrl);
  if (!match) {
    return structuredError('endpoint_rejected', 'Endpoint is not a trusted local address.');
  }
  const host = match[1];
  const port = match[2] === undefined ? config.defaultPort : Number(match[2]);
  if (!ALLOWED_HOSTS.includes(host) || !Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) {
    return structuredError('endpoint_rejected', 'Endpoint is not a trusted local address.');
  }
  return { ok: true, origin: `http://${host}:${port}` };
}

function resolveRoute(runtime, routeId) {
  if (!Object.prototype.hasOwnProperty.call(RUNTIMES, runtime)) {
    return null;
  }
  const routes = RUNTIMES[runtime].routes;
  return Object.prototype.hasOwnProperty.call(routes, routeId) ? routes[routeId] : null;
}

function byteLength(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function responseTooLargeError() {
  const error = new Error('Local runtime response body exceeds the size limit.');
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
    throw new Error('Local runtime response has no body.');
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

function abortedResult(contextSignal, timeoutMs) {
  if (contextSignal && contextSignal.aborted) {
    return structuredError(
      'context_closed',
      'The extension context was closed during the request (Conduits IPC channel destroyed).'
    );
  }
  return structuredError(
    'timeout',
    `The local runtime did not respond within ${timeoutMs / 1000} seconds.`
  );
}

/**
 * The only function that touches the network. Executes one allowlisted
 * route against one trusted loopback endpoint. Returns
 * { ok: true, status, text } or a structured error. Error results carry
 * fixed messages and numeric status only.
 */
async function executeRoute({ runtime, routeId, baseUrl, body, timeoutMs, contextSignal }) {
  const route = resolveRoute(runtime, routeId);
  if (!route) {
    return structuredError('route_rejected', 'Route is not in the allowlist.');
  }
  const endpoint = resolveEndpoint(runtime, baseUrl);
  if (!endpoint.ok) {
    return endpoint;
  }

  let serializedBody;
  if (route.method === 'POST') {
    serializedBody = JSON.stringify(body);
    if (typeof serializedBody !== 'string' || byteLength(serializedBody) > MAX_REQUEST_BYTES) {
      return structuredError('request_too_large', 'Request exceeds the size limit.');
    }
  }

  if (contextSignal && contextSignal.aborted) {
    return abortedResult(contextSignal, timeoutMs);
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const onContextAbort = () => controller.abort();
  if (contextSignal) {
    contextSignal.addEventListener('abort', onContextAbort, { once: true });
  }

  try {
    const init = {
      method: route.method,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    };
    if (route.method === 'POST') {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = serializedBody;
    }

    let response;
    try {
      response = await fetch(`${endpoint.origin}${route.path}`, init);
    } catch (error) {
      if (error && error.name === 'AbortError') {
        return abortedResult(contextSignal, timeoutMs);
      }
      return structuredError('connection_error', 'Could not connect to the local runtime.');
    }

    if (!response.ok) {
      return {
        ok: false,
        error: { code: 'http_error', message: 'The local runtime returned an HTTP error.', status: response.status },
      };
    }

    try {
      const text = await readBoundedText(response, MAX_RESPONSE_BYTES);
      return { ok: true, status: response.status, text };
    } catch (error) {
      if (error && error.name === 'ResponseBodyTooLargeError') {
        return structuredError('response_too_large', 'Local runtime response exceeds the size limit.');
      }
      if (error && error.name === 'AbortError') {
        return abortedResult(contextSignal, timeoutMs);
      }
      return structuredError('invalid_response', 'Local runtime response body could not be read.');
    }
  } finally {
    clearTimeout(timeoutId);
    if (contextSignal) {
      contextSignal.removeEventListener('abort', onContextAbort);
    }
  }
}

/**
 * Validates a chat request against an allowed key list. Any other key is
 * rejected, with media-like keys reported separately.
 */
function validateChatRequest(request, allowedKeys = CHAT_REQUEST_KEYS) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) {
    return structuredError('invalid_request', 'chat() requires { model: string, prompt: string }.');
  }
  for (const key of Object.keys(request)) {
    if (!allowedKeys.includes(key)) {
      return MEDIA_KEY_PATTERN.test(key)
        ? structuredError('media_rejected', 'Media input is not accepted by the bridge.')
        : structuredError('invalid_request', 'chat() received an unsupported field.');
    }
  }
  if (typeof request.model !== 'string' || typeof request.prompt !== 'string') {
    return structuredError('invalid_request', 'chat() requires { model: string, prompt: string }.');
  }
  if (request.model.length === 0 || request.model.length > MAX_MODEL_NAME_LENGTH) {
    return structuredError('invalid_request', 'chat() received an invalid model name.');
  }
  return validateLifecycleFields(request);
}

function validateLifecycleFields(request) {
  if (request.requestId !== undefined && !isValidRequestId(request.requestId)) {
    return structuredError('invalid_request', 'requestId is invalid.');
  }
  if (request.timeoutMs !== undefined) {
    const t = request.timeoutMs;
    if (!Number.isInteger(t) || t < MIN_TIMEOUT_MS || t > REQUEST_TIMEOUT_MS) {
      return structuredError('invalid_request', 'timeoutMs is out of range.');
    }
  }
  return { ok: true };
}

function isValidRequestId(value) {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value);
}

/**
 * Validates the optional options object of a probe. Only { baseUrl,
 * requestId } is accepted; anything else is rejected.
 */
function validateProbeOptions(options) {
  if (options === undefined || options === null) {
    return { ok: true };
  }
  if (typeof options !== 'object' || Array.isArray(options)) {
    return structuredError('invalid_request', 'Probe options are invalid.');
  }
  for (const key of Object.keys(options)) {
    if (!LLAMACPP_PROBE_KEYS.includes(key)) {
      return MEDIA_KEY_PATTERN.test(key)
        ? structuredError('media_rejected', 'Media input is not accepted by the bridge.')
        : structuredError('invalid_request', 'Probe received an unsupported field.');
    }
  }
  return validateLifecycleFields(options);
}

async function callOllamaChat(request, contextSignal) {
  const result = await executeRoute({
    runtime: 'ollama',
    routeId: 'chat',
    baseUrl: request.baseUrl,
    body: {
      model: request.model,
      messages: [{ role: 'user', content: request.prompt }],
      format: 'json',
      stream: false,
      options: { temperature: 0.1 },
    },
    timeoutMs: REQUEST_TIMEOUT_MS,
    contextSignal,
  });

  if (!result.ok) {
    if (result.error.code === 'http_error' && result.error.status === 404) {
      return structuredError('model_not_found', `Model "${request.model}" was not found in Ollama.`);
    }
    if (result.error.code === 'http_error') {
      return {
        ok: false,
        error: { code: 'http_error', message: 'Ollama returned an HTTP error.', status: result.error.status },
      };
    }
    return result;
  }

  let data;
  try {
    data = JSON.parse(result.text);
  } catch (_e) {
    return structuredError('invalid_response', 'Ollama response was not valid JSON.');
  }

  if (!data || !data.message || typeof data.message.content !== 'string') {
    return structuredError('invalid_response', 'Ollama response contains no message content.');
  }

  return { ok: true, content: data.message.content };
}

async function callLlamaCppChat(request, contextSignal) {
  return executeRoute({
    runtime: 'llamacpp',
    routeId: 'chat',
    baseUrl: request.baseUrl,
    body: {
      model: request.model,
      messages: [{ role: 'user', content: request.prompt }],
      stream: false,
      temperature: 0.1,
      cache_prompt: false,
      response_format: { type: 'json_object' },
    },
    timeoutMs: request.timeoutMs === undefined ? REQUEST_TIMEOUT_MS : request.timeoutMs,
    contextSignal,
  });
}

function textResult(result) {
  return result.ok ? { ok: true, text: result.text } : result;
}

var ollamaBridge = class extends ExtensionCommon.ExtensionAPI {
  getAPI(context) {
    const activeControllers = new Set();

    context.callOnClose({
      close() {
        for (const ctrl of activeControllers) {
          ctrl.abort();
        }
        activeControllers.clear();
        controllersById.clear();
      },
    });

    const controllersById = new Map();

    async function tracked(run, requestId) {
      if (requestId !== undefined && controllersById.has(requestId)) {
        return structuredError('invalid_request', 'requestId is already in use.');
      }
      const controller = new AbortController();
      activeControllers.add(controller);
      if (requestId !== undefined) {
        controllersById.set(requestId, controller);
      }
      try {
        return await run(controller.signal);
      } finally {
        activeControllers.delete(controller);
        if (requestId !== undefined) {
          controllersById.delete(requestId);
        }
      }
    }

    return {
      ollamaBridge: {
        async chat(request) {
          const validation = validateChatRequest(request);
          if (!validation.ok) {
            return validation;
          }
          return tracked((signal) => callOllamaChat(request, signal), request.requestId);
        },

        async healthCheck() {
          const result = await tracked((signal) =>
            executeRoute({ runtime: 'ollama', routeId: 'health', timeoutMs: HEALTH_TIMEOUT_MS, contextSignal: signal })
          );
          return { reachable: result.ok === true };
        },

        async listModels() {
          const result = await tracked((signal) =>
            executeRoute({ runtime: 'ollama', routeId: 'models', timeoutMs: MODELS_TIMEOUT_MS, contextSignal: signal })
          );
          if (!result.ok) {
            return { ok: false, error: result.error.status ? `HTTP ${result.error.status}` : result.error.code };
          }
          try {
            const data = JSON.parse(result.text);
            return { ok: true, models: (data && data.models) ?? [] };
          } catch (_e) {
            return { ok: false, error: 'invalid_response' };
          }
        },

        async llamacppChat(request) {
          const validation = validateChatRequest(request, LLAMACPP_CHAT_REQUEST_KEYS);
          if (!validation.ok) {
            return validation;
          }
          return textResult(await tracked((signal) => callLlamaCppChat(request, signal), request.requestId));
        },

        async llamacppHealthCheck(options) {
          const validation = validateProbeOptions(options);
          if (!validation.ok) {
            return { reachable: false, error: validation.error };
          }
          const opts = options || {};
          const result = await tracked(
            (signal) =>
              executeRoute({
                runtime: 'llamacpp',
                routeId: 'health',
                baseUrl: opts.baseUrl,
                timeoutMs: HEALTH_TIMEOUT_MS,
                contextSignal: signal,
              }),
            opts.requestId
          );
          return result.ok ? { reachable: true } : { reachable: false, error: result.error };
        },

        async llamacppListModels(options) {
          const validation = validateProbeOptions(options);
          if (!validation.ok) {
            return validation;
          }
          const opts = options || {};
          return textResult(
            await tracked(
              (signal) =>
                executeRoute({
                  runtime: 'llamacpp',
                  routeId: 'models',
                  baseUrl: opts.baseUrl,
                  timeoutMs: MODELS_TIMEOUT_MS,
                  contextSignal: signal,
                }),
              opts.requestId
            )
          );
        },

        async cancelRequest(requestId) {
          if (!isValidRequestId(requestId)) {
            return structuredError('invalid_request', 'requestId is invalid.');
          }
          const controller = controllersById.get(requestId);
          if (controller) {
            controller.abort();
          }
          return { ok: true };
        },
      },
    };
  }
};
