'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createModelProvider } = require('../packages/providers/model-provider.cjs');

function successResponse(value = { id: 'probe-1', choices: [{ message: { content: 'OK' } }] }) {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
}

test('model provider probes an OpenAI-compatible v1 endpoint without persisting or exposing secrets', async () => {
  let request;
  const provider = createModelProvider({
    endpoint: 'https://api.example.test/v1',
    apiKey: 'secret-key',
    model: 'coder',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options, body: JSON.parse(options.body) };
      return successResponse();
    },
  });

  assert.equal(provider.kind, 'openai-compatible');
  assert.deepEqual(provider.capabilities, { chat: true, vision: false, audio: false, streaming: false });
  const result = await provider.testConnection();

  assert.equal(result.ok, true);
  assert.equal(result.code, 'MODEL_CONNECTION_OK');
  assert.equal(result.provider, 'openai-compatible');
  assert.equal(result.model, 'coder');
  assert.equal(request.url, 'https://api.example.test/v1/chat/completions');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.redirect, 'error');
  assert.equal(request.options.headers.authorization, 'Bearer secret-key');
  assert.deepEqual(request.body, {
    model: 'coder',
    messages: [{ role: 'user', content: 'Reply with OK only.' }],
    max_tokens: 1,
    temperature: 0,
  });
  assert.doesNotMatch(JSON.stringify(result), /secret-key|authorization|Bearer/i);
});

test('model provider rejects missing models before making a request', async () => {
  let calls = 0;
  const provider = createModelProvider({ endpoint: 'https://api.example.test/v1', fetchImpl: async () => { calls += 1; return successResponse(); } });
  assert.deepEqual(await provider.testConnection(), { ok: false, code: 'MODEL_REQUIRED', message: 'Model name is required.' });
  assert.equal(calls, 0);
});

test('model provider maps authorization, endpoint, rate limit and server failures to stable codes', async (t) => {
  for (const [status, code] of [[401, 'MODEL_AUTH_FAILED'], [404, 'MODEL_ENDPOINT_NOT_FOUND'], [429, 'MODEL_RATE_LIMITED'], [503, 'MODEL_PROVIDER_UNAVAILABLE']]) {
    await t.test(`${status} -> ${code}`, async () => {
      const provider = createModelProvider({ endpoint: 'https://api.example.test/v1', model: 'coder', apiKey: 'secret-key', fetchImpl: async () => new Response('Bearer secret-key', { status }) });
      const result = await provider.testConnection();
      assert.equal(result.ok, false);
      assert.equal(result.code, code);
      assert.doesNotMatch(JSON.stringify(result), /secret-key|Bearer/i);
    });
  }
});

test('model provider handles timeout, malformed JSON and unsupported endpoint paths', async (t) => {
  await t.test('timeout', async () => {
    const provider = createModelProvider({
      endpoint: 'https://api.example.test/v1', model: 'coder', timeoutMs: 5,
      fetchImpl: (_url, options) => new Promise((resolve, reject) => {
        options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      }),
    });
    assert.deepEqual(await provider.testConnection(), { ok: false, code: 'MODEL_TIMEOUT', message: 'Model connection timed out.' });
  });

  await t.test('malformed response', async () => {
    const provider = createModelProvider({ endpoint: 'https://api.example.test/v1', model: 'coder', fetchImpl: async () => new Response('not-json', { status: 200 }) });
    assert.deepEqual(await provider.testConnection(), { ok: false, code: 'MODEL_RESPONSE_INVALID', message: 'Model returned an invalid response.' });
  });

  await t.test('unsupported endpoint path', async () => {
    const provider = createModelProvider({ endpoint: 'https://api.example.test/v1/coding-assistant', model: 'coder', fetchImpl: async () => successResponse() });
    assert.deepEqual(await provider.testConnection(), { ok: false, code: 'MODEL_ENDPOINT_INVALID', message: 'Use an OpenAI-compatible /chat/completions endpoint or a /v1 base URL.' });
  });
});

test('model provider validates HTTP endpoints and timeout bounds', () => {
  assert.throws(() => createModelProvider({ endpoint: 'file:///tmp/model', model: 'coder' }), /HTTP URL/i);
  assert.throws(() => createModelProvider({ endpoint: 'https://user:pass@example.test/v1', model: 'coder' }), /credentials/i);
  assert.throws(() => createModelProvider({ endpoint: 'https://api.example.test/v1', model: 'coder', timeoutMs: 0 }), /timeout/i);
});
