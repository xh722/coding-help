'use strict';

const DEFAULT_TIMEOUT_MS = 15000;
const MAX_STREAM_TEXT_LENGTH = 200000;
const PROBE_MESSAGE = 'Reply with OK only.';
const ANTHROPIC_VERSION = '2023-06-01';
const MODEL_PROTOCOLS = Object.freeze(['auto', 'openai-chat', 'openai-responses', 'anthropic-messages']);

function invalidResult(message) {
  return { ok: false, code: 'MODEL_ENDPOINT_INVALID', message };
}

function normalizeModelProtocol(protocol = 'auto') {
  const normalized = typeof protocol === 'string' && protocol.trim() ? protocol.trim().toLowerCase() : 'auto';
  if (!MODEL_PROTOCOLS.includes(normalized)) throw new TypeError(`Unsupported model protocol: ${normalized}.`);
  return normalized;
}

function validateEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint.trim()) throw new TypeError('Model endpoint is required.');
  let url;
  try { url = new URL(endpoint); } catch { throw new TypeError('Model endpoint must be a valid URL.'); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError('Model endpoint must be an HTTP URL.');
  if (url.username || url.password) throw new TypeError('Model endpoint must not contain credentials.');
  return url;
}

function normalizedPath(url) {
  return url.pathname.replace(/\/+$/, '');
}

function protocolForPath(pathname) {
  if (/\/messages$/i.test(pathname)) return 'anthropic-messages';
  if (/\/responses$/i.test(pathname)) return 'openai-responses';
  if (/\/chat\/completions$/i.test(pathname)) return 'openai-chat';
  if (/\/v1$/i.test(pathname)) return 'openai-chat';
  return null;
}

function endpointSuffix(protocol) {
  if (protocol === 'anthropic-messages') return '/messages';
  if (protocol === 'openai-responses') return '/responses';
  if (protocol === 'openai-chat') return '/chat/completions';
  return null;
}

function resolveProtocol(url, requestedProtocol = 'auto') {
  const protocol = normalizeModelProtocol(requestedProtocol);
  return protocol === 'auto' ? protocolForPath(normalizedPath(url)) : protocol;
}

function resolveModelEndpoint(url, requestedProtocol = 'auto') {
  const protocol = resolveProtocol(url, requestedProtocol);
  if (!protocol) return { protocol: null, url: null };
  const pathname = normalizedPath(url);
  const suffix = endpointSuffix(protocol);
  const resolved = new URL(url.href);
  if (pathname.endsWith(suffix)) return { protocol, url: resolved };
  if (/\/v1$/i.test(pathname)) {
    resolved.pathname = `${pathname}${suffix}`;
    return { protocol, url: resolved };
  }
  return { protocol: null, url: null };
}

function inputContent(content) {
  if (Array.isArray(content)) return content.map((part) => ({ type: part?.type || 'input_text', text: String(part?.text ?? part?.content ?? '') }));
  return [{ type: 'input_text', text: String(content ?? '') }];
}

function buildMessagesBody(protocol, { model, messages, system, maxTokens, temperature, stream = false }) {
  const normalizedMessages = Array.isArray(messages) ? messages.map((message) => ({ role: String(message?.role || 'user'), content: message?.content ?? '' })) : [];
  if (protocol === 'openai-responses') {
    return {
      model,
      ...(system ? { instructions: String(system) } : {}),
      input: normalizedMessages.map((message) => ({ role: message.role, content: inputContent(message.content) })),
      max_output_tokens: maxTokens,
      ...(Number.isFinite(temperature) ? { temperature } : {}),
      ...(stream ? { stream: true } : {}),
    };
  }
  if (protocol === 'anthropic-messages') {
    return {
      model,
      ...(system ? { system: String(system) } : {}),
      messages: normalizedMessages,
      max_tokens: maxTokens,
      ...(Number.isFinite(temperature) ? { temperature } : {}),
      ...(stream ? { stream: true } : {}),
    };
  }
  return {
    model,
    messages: normalizedMessages,
    max_tokens: maxTokens,
    ...(Number.isFinite(temperature) ? { temperature } : {}),
    ...(stream ? { stream: true } : {}),
  };
}

function buildRequest(protocol, { apiKey, model, messages, system, maxTokens, temperature, stream = false }) {
  const headers = { accept: stream ? 'text/event-stream, application/json' : 'application/json', 'content-type': 'application/json' };
  if (protocol === 'anthropic-messages') {
    if (apiKey) headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = ANTHROPIC_VERSION;
  } else if (apiKey) {
    headers.authorization = `Bearer ${apiKey}`;
  }
  return { method: 'POST', redirect: 'error', headers, body: JSON.stringify(buildMessagesBody(protocol, { model, messages, system, maxTokens, temperature, stream })) };
}

function streamTextFromEvent(protocol, eventType, value) {
  if (!value || typeof value !== 'object') return '';
  const type = eventType || value.type || '';
  if (protocol === 'openai-responses') {
    return type === 'response.output_text.delta' || typeof value.delta === 'string' ? value.delta : '';
  }
  if (protocol === 'anthropic-messages') {
    return type === 'content_block_delta' && value.delta?.type === 'text_delta' ? value.delta.text : '';
  }
  const content = value.choices?.[0]?.delta?.content ?? value.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => String(part?.text ?? part?.content ?? '')).join('');
  return '';
}

function parseSseEvent(block) {
  let eventType = '';
  const data = [];
  for (const line of block.split(/\r?\n/u)) {
    if (line.startsWith('event:')) eventType = line.slice(6).trim();
    if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (!data.length) return null;
  const payload = data.join('\n').trim();
  if (payload === '[DONE]') return { done: true };
  try { return { eventType, value: JSON.parse(payload) }; } catch { return null; }
}

async function readStreamResponse(response, protocol, onDelta) {
  const contentType = String(response?.headers?.get?.('content-type') || '').toLowerCase();
  if (!contentType.includes('text/event-stream') || typeof response?.body?.getReader !== 'function') {
    let value;
    try { value = await response.json(); } catch { return { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an invalid response.' }; }
    const text = textFromValue(protocol, value);
    if (!text) return { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an empty response.' };
    onDelta?.(text);
    return { ok: true, text };
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffered = '';
  let text = '';
  let finished = false;
  const consumeBlock = (block) => {
    const parsed = parseSseEvent(block);
    if (!parsed) return;
    if (parsed.done) { finished = true; return; }
    const delta = streamTextFromEvent(protocol, parsed.eventType, parsed.value);
    if (!delta) return;
    text += delta;
    if (text.length > MAX_STREAM_TEXT_LENGTH) throw Object.assign(new Error('Model response is too large.'), { code: 'MODEL_RESPONSE_INVALID' });
    onDelta?.(delta);
  };
  while (!finished) {
    const next = await reader.read();
    if (next.done) break;
    buffered += decoder.decode(next.value, { stream: true });
    let separator;
    while ((separator = buffered.search(/\r?\n\r?\n/u)) >= 0) {
      const block = buffered.slice(0, separator);
      buffered = buffered.slice(separator).replace(/^\r?\n\r?\n/u, '');
      consumeBlock(block);
      if (finished) break;
    }
  }
  buffered += decoder.decode();
  if (!finished && buffered.trim()) consumeBlock(buffered);
  if (!text) return { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an empty response.' };
  return { ok: true, text };
}

function textFromValue(protocol, value) {
  if (protocol === 'openai-responses') {
    if (typeof value?.output_text === 'string') return value.output_text.trim();
    const parts = [];
    for (const item of Array.isArray(value?.output) ? value.output : []) {
      for (const content of Array.isArray(item?.content) ? item.content : []) if (typeof content?.text === 'string') parts.push(content.text);
    }
    return parts.join('').trim();
  }
  if (protocol === 'anthropic-messages') {
    return (Array.isArray(value?.content) ? value.content : []).filter((part) => typeof part?.text === 'string').map((part) => part.text).join('').trim();
  }
  const content = value?.choices?.[0]?.message?.content ?? value?.choices?.[0]?.text;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) return content.map((part) => String(part?.text ?? part?.content ?? '')).join('').trim();
  return '';
}

function isValidProbeResponse(protocol, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (protocol === 'openai-responses') return typeof value.output_text === 'string' || Array.isArray(value.output) || typeof value.id === 'string';
  if (protocol === 'anthropic-messages') return Array.isArray(value.content) || typeof value.id === 'string';
  return Array.isArray(value.choices) || typeof value.id === 'string' || typeof value.model === 'string';
}

function resultForStatus(status) {
  if (status === 401 || status === 403) return { ok: false, code: 'MODEL_AUTH_FAILED', message: 'Model authentication failed. Check the API key.' };
  if (status === 404) return { ok: false, code: 'MODEL_ENDPOINT_NOT_FOUND', message: 'Model endpoint was not found. Check the URL.' };
  if (status === 429) return { ok: false, code: 'MODEL_RATE_LIMITED', message: 'Model provider rate-limited the connection test. Try again later.' };
  if (status >= 500) return { ok: false, code: 'MODEL_PROVIDER_UNAVAILABLE', message: 'Model provider is unavailable. Try again later.' };
  return { ok: false, code: 'MODEL_PROVIDER_UNAVAILABLE', message: 'Model provider rejected the connection test.' };
}

function createModelProvider({ endpoint, apiKey = '', model = '', protocol = 'auto', fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  const endpointUrl = validateEndpoint(endpoint);
  const requestedProtocol = normalizeModelProtocol(protocol);
  const resolved = resolveModelEndpoint(endpointUrl, requestedProtocol);
  if (typeof fetchImpl !== 'function') throw new TypeError('A model provider fetch implementation is required.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new TypeError('Invalid model provider timeout.');
  const normalizedApiKey = typeof apiKey === 'string' ? apiKey.trim() : '';
  const normalizedModel = typeof model === 'string' ? model.trim() : '';

  async function send({ messages, system, maxTokens = 256, temperature = 0, signal } = {}) {
    if (!normalizedModel) return { ok: false, code: 'MODEL_REQUIRED', message: 'Model name is required.' };
    if (!resolved.protocol || !resolved.url) return invalidResult('Use an OpenAI-compatible /chat/completions endpoint or a /v1 base URL.');
    const controller = new AbortController();
    let timedOut = false;
    const abortFromCaller = () => controller.abort(signal?.reason);
    if (signal?.aborted) abortFromCaller();
    else signal?.addEventListener?.('abort', abortFromCaller, { once: true });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    const startedAt = Date.now();
    try {
      const response = await fetchImpl(resolved.url, { ...buildRequest(resolved.protocol, { apiKey: normalizedApiKey, model: normalizedModel, messages, system, maxTokens, temperature }), signal: controller.signal });
      if (!response?.ok) return resultForStatus(Number(response?.status) || 0);
      let value;
      try { value = await response.json(); } catch { return { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an invalid response.' }; }
      return { ok: true, value, latencyMs: Math.max(0, Date.now() - startedAt) };
    } catch (error) {
      if (timedOut || error?.name === 'AbortError') return { ok: false, code: 'MODEL_TIMEOUT', message: 'Model connection timed out.' };
      return { ok: false, code: 'MODEL_PROVIDER_UNAVAILABLE', message: 'Model provider could not be reached.' };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', abortFromCaller);
    }
  }

  async function stream({ messages, system, maxTokens = 2048, temperature = 0.2, signal, onDelta } = {}) {
    if (!normalizedModel) return { ok: false, code: 'MODEL_REQUIRED', message: 'Model name is required.' };
    if (!resolved.protocol || !resolved.url) return invalidResult('Use a supported model endpoint or a /v1 base URL.');
    const controller = new AbortController();
    let timedOut = false;
    const abortFromCaller = () => controller.abort(signal?.reason);
    if (signal?.aborted) abortFromCaller();
    else signal?.addEventListener?.('abort', abortFromCaller, { once: true });
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, timeoutMs);
    try {
      const response = await fetchImpl(resolved.url, { ...buildRequest(resolved.protocol, { apiKey: normalizedApiKey, model: normalizedModel, messages, system, maxTokens, temperature, stream: true }), signal: controller.signal });
      if (!response?.ok) return resultForStatus(Number(response?.status) || 0);
      const result = await readStreamResponse(response, resolved.protocol, onDelta);
      return result.ok ? { ...result, protocol: resolved.protocol, model: normalizedModel } : result;
    } catch (error) {
      if (error?.code === 'MODEL_RESPONSE_INVALID') return { ok: false, code: error.code, message: 'Model returned an invalid response.' };
      if (timedOut || error?.name === 'AbortError') return { ok: false, code: 'MODEL_TIMEOUT', message: 'Model connection timed out.' };
      return { ok: false, code: 'MODEL_PROVIDER_UNAVAILABLE', message: 'Model provider could not be reached.' };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener?.('abort', abortFromCaller);
    }
  }

  return {
    kind: 'model-provider',
    protocol: resolved.protocol,
    capabilities: { chat: true, vision: false, audio: false, streaming: true },
    async testConnection() {
      const result = await send({ messages: [{ role: 'user', content: PROBE_MESSAGE }], maxTokens: 1, temperature: 0 });
      if (!result.ok) return result;
      if (!isValidProbeResponse(resolved.protocol, result.value)) return { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an invalid response.' };
      return { ok: true, code: 'MODEL_CONNECTION_OK', message: 'Model connection succeeded.', provider: resolved.protocol === 'openai-chat' ? 'openai-compatible' : resolved.protocol, protocol: resolved.protocol, model: normalizedModel, latencyMs: result.latencyMs };
    },
    async complete({ messages, system, maxTokens = 2048, temperature = 0.2, signal } = {}) {
      const result = await send({ messages, system, maxTokens, temperature, signal });
      if (!result.ok) return result;
      const text = textFromValue(resolved.protocol, result.value);
      if (!text) return { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an empty response.' };
      return { ok: true, text, protocol: resolved.protocol, model: normalizedModel };
    },
    stream,
  };
}

module.exports = {
  ANTHROPIC_VERSION,
  DEFAULT_TIMEOUT_MS,
  MAX_STREAM_TEXT_LENGTH,
  MODEL_PROTOCOLS,
  buildMessagesBody,
  createModelProvider,
  isValidProbeResponse,
  normalizeModelProtocol,
  resolveModelEndpoint,
  resolveProtocol,
  textFromValue,
};
