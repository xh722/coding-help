'use strict';

const DEFAULT_TIMEOUT_MS = 15000;
const PROBE_MESSAGE = 'Reply with OK only.';

function invalidResult(message) {
  return { ok: false, code: 'MODEL_ENDPOINT_INVALID', message };
}

function resolveChatEndpoint(url) {
  const pathname = url.pathname.replace(/\/+$/, '');
  if (/\/chat\/completions$/i.test(pathname)) return new URL(url.href);
  if (/\/v1$/i.test(pathname)) {
    const resolved = new URL(url.href);
    resolved.pathname = `${pathname}/chat/completions`;
    return resolved;
  }
  return null;
}

function validateEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint.trim()) throw new TypeError('Model endpoint is required.');
  let url;
  try { url = new URL(endpoint); } catch { throw new TypeError('Model endpoint must be a valid URL.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError('Model endpoint must be an HTTP URL.');
  if (url.username || url.password) throw new TypeError('Model endpoint must not contain credentials.');
  return url;
}

function isValidProbeResponse(value) {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value) && (
    Array.isArray(value.choices) || value.output !== undefined || typeof value.id === 'string' || typeof value.model === 'string'
  ));
}

function resultForStatus(status) {
  if (status === 401 || status === 403) return { ok: false, code: 'MODEL_AUTH_FAILED', message: 'Model authentication failed. Check the API key.' };
  if (status === 404) return { ok: false, code: 'MODEL_ENDPOINT_NOT_FOUND', message: 'Model endpoint was not found. Check the URL.' };
  if (status === 429) return { ok: false, code: 'MODEL_RATE_LIMITED', message: 'Model provider rate-limited the connection test. Try again later.' };
  if (status >= 500) return { ok: false, code: 'MODEL_PROVIDER_UNAVAILABLE', message: 'Model provider is unavailable. Try again later.' };
  return { ok: false, code: 'MODEL_PROVIDER_UNAVAILABLE', message: 'Model provider rejected the connection test.' };
}

function createModelProvider({ endpoint, apiKey = '', model = '', fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const endpointUrl = validateEndpoint(endpoint);
  if (typeof fetchImpl !== 'function') throw new TypeError('A model provider fetch implementation is required.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new TypeError('Invalid model provider timeout.');
  const chatEndpoint = resolveChatEndpoint(endpointUrl);
  const normalizedApiKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  const normalizedModel = typeof model === 'string' ? model.trim() : '';

  return {
    kind: 'openai-compatible',
    capabilities: { chat: true, vision: false, audio: false, streaming: false },
    async testConnection() {
      if (!normalizedModel) return { ok: false, code: 'MODEL_REQUIRED', message: 'Model name is required.' };
      if (!chatEndpoint) return invalidResult('Use an OpenAI-compatible /chat/completions endpoint or a /v1 base URL.');

      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
      const startedAt = Date.now();
      try {
        const response = await fetchImpl(chatEndpoint, {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: {
            accept: 'application/json',
            'content-type': 'application/json',
            ...(normalizedApiKey ? { authorization: `Bearer ${normalizedApiKey}` } : {}),
          },
          body: JSON.stringify({ model: normalizedModel, messages: [{ role: 'user', content: PROBE_MESSAGE }], max_tokens: 1, temperature: 0 }),
        });
        if (!response?.ok) return resultForStatus(Number(response?.status) || 0);
        let value;
        try { value = await response.json(); } catch { return { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an invalid response.' }; }
        if (!isValidProbeResponse(value)) return { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an invalid response.' };
        return { ok: true, code: 'MODEL_CONNECTION_OK', message: 'Model connection succeeded.', provider: 'openai-compatible', model: normalizedModel, latencyMs: Math.max(0, Date.now() - startedAt) };
      } catch (error) {
        if (timedOut || error?.name === 'AbortError') return { ok: false, code: 'MODEL_TIMEOUT', message: 'Model connection timed out.' };
        return { ok: false, code: 'MODEL_PROVIDER_UNAVAILABLE', message: 'Model provider could not be reached.' };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { DEFAULT_TIMEOUT_MS, createModelProvider, isValidProbeResponse, resolveChatEndpoint };
