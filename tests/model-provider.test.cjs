'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createModelProvider } = require('../packages/providers/model-provider.cjs');

function successResponse(value = { id: 'probe-1', choices: [{ message: { content: 'OK' } }] }) {
  return new Response(JSON.stringify(value), { status: 200, headers: { 'content-type': 'application/json' } });
}

function streamResponse(chunks, contentType = 'text/event-stream') {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  }), { status: 200, headers: { 'content-type': contentType } });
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

  assert.equal(provider.kind, 'model-provider');
  assert.equal(provider.protocol, 'openai-chat');
  assert.deepEqual(provider.capabilities, { chat: true, vision: false, audio: false, streaming: true });
  const result = await provider.testConnection();

  assert.equal(result.ok, true);
  assert.equal(result.code, 'MODEL_CONNECTION_OK');
  assert.equal(result.provider, 'openai-compatible');
  assert.equal(result.protocol, 'openai-chat');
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

test('model provider supports OpenAI Responses with protocol-specific URL and body', async () => {
  let request;
  const provider = createModelProvider({
    endpoint: 'https://api.example.test/v1',
    protocol: 'openai-responses',
    apiKey: 'responses-secret',
    model: 'reasoner',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options, body: JSON.parse(options.body) };
      return successResponse({ id: 'resp-1', output_text: 'OK' });
    },
  });

  assert.equal(provider.protocol, 'openai-responses');
  assert.equal((await provider.testConnection()).ok, true);
  assert.equal(request.url, 'https://api.example.test/v1/responses');
  assert.equal(request.options.headers.authorization, 'Bearer responses-secret');
  assert.deepEqual(request.body, {
    model: 'reasoner',
    input: [{ role: 'user', content: [{ type: 'input_text', text: 'Reply with OK only.' }] }],
    max_output_tokens: 1,
    temperature: 0,
  });
});

test('model provider supports Anthropic Messages with protocol-specific headers and body', async () => {
  let request;
  const provider = createModelProvider({
    endpoint: 'https://api.example.test/v1',
    protocol: 'anthropic-messages',
    apiKey: 'anthropic-secret',
    model: 'claude-test',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options, body: JSON.parse(options.body) };
      return successResponse({ id: 'msg-1', content: [{ type: 'text', text: 'OK' }] });
    },
  });

  assert.equal(provider.protocol, 'anthropic-messages');
  assert.equal((await provider.testConnection()).ok, true);
  assert.equal(request.url, 'https://api.example.test/v1/messages');
  assert.equal(request.options.headers['x-api-key'], 'anthropic-secret');
  assert.equal(request.options.headers['anthropic-version'], '2023-06-01');
  assert.equal(request.options.headers.authorization, undefined);
  assert.deepEqual(request.body, {
    model: 'claude-test',
    messages: [{ role: 'user', content: 'Reply with OK only.' }],
    max_tokens: 1,
    temperature: 0,
  });
});

test('model provider auto-detects protocol from endpoint suffixes', () => {
  assert.equal(createModelProvider({ endpoint: 'https://api.example.test/v1/messages', model: 'claude' }).protocol, 'anthropic-messages');
  assert.equal(createModelProvider({ endpoint: 'https://api.example.test/v1/responses', model: 'reasoner' }).protocol, 'openai-responses');
  assert.equal(createModelProvider({ endpoint: 'https://api.example.test/v1', model: 'chat' }).protocol, 'openai-chat');
});

test('model provider completes and normalizes text for all supported protocols', async (t) => {
  const cases = [
    { protocol: 'openai-chat', response: { choices: [{ message: { content: 'chat answer' } }] }, expected: 'chat answer' },
    { protocol: 'openai-responses', response: { output: [{ content: [{ type: 'output_text', text: 'responses answer' }] }] }, expected: 'responses answer' },
    { protocol: 'anthropic-messages', response: { content: [{ type: 'text', text: 'anthropic answer' }] }, expected: 'anthropic answer' },
  ];
  for (const item of cases) {
    await t.test(item.protocol, async () => {
      const provider = createModelProvider({
        endpoint: item.protocol === 'openai-chat' ? 'https://api.example.test/v1' : `https://api.example.test/${item.protocol === 'openai-responses' ? 'v1/responses' : 'v1/messages'}`,
        protocol: item.protocol,
        model: 'model',
        fetchImpl: async () => successResponse(item.response),
      });
      const result = await provider.complete({ messages: [{ role: 'user', content: 'Explain this.' }] });
      assert.deepEqual(result, { ok: true, text: item.expected, protocol: item.protocol, model: 'model' });
    });
  }
});

test('model provider rejects unsupported explicit protocols without making a request', () => {
  assert.throws(() => createModelProvider({ endpoint: 'https://api.example.test/v1', protocol: 'gemini', model: 'model' }), /protocol/i);
});

test('model provider streams OpenAI Chat deltas and returns a normalized final answer', async () => {
  const deltas = [];
  let request;
  const provider = createModelProvider({
    endpoint: 'https://api.example.test/v1', model: 'chat-model',
    fetchImpl: async (url, options) => {
      request = { url: String(url), body: JSON.parse(options.body) };
      return streamResponse([
        'data: {"choices":[{"delta":{"content":"first "}}]}\n\n',
        'data: {"choices":[{"delta":{"content":"answer"}}]}\n\n',
        'data: [DONE]\n\n',
      ]);
    },
  });

  const result = await provider.stream({ messages: [{ role: 'user', content: 'Explain.' }], onDelta: (text) => deltas.push(text) });

  assert.equal(request.url, 'https://api.example.test/v1/chat/completions');
  assert.equal(request.body.stream, true);
  assert.deepEqual(deltas, ['first ', 'answer']);
  assert.deepEqual(result, { ok: true, text: 'first answer', protocol: 'openai-chat', model: 'chat-model' });
});

test('model provider parses OpenAI Responses and Anthropic Messages SSE events', async (t) => {
  const cases = [
    {
      protocol: 'openai-responses', endpoint: 'https://api.example.test/v1',
      chunks: ['event: response.output_text.delta\ndata: {"delta":"response "}\n\n', 'event: response.output_text.delta\ndata: {"delta":"answer"}\n\n'],
      expected: 'response answer',
    },
    {
      protocol: 'anthropic-messages', endpoint: 'https://api.example.test/v1',
      chunks: ['event: content_block_delta\ndata: {"delta":{"type":"text_delta","text":"anthropic "}}\n\n', 'event: content_block_delta\ndata: {"delta":{"type":"text_delta","text":"answer"}}\n\n'],
      expected: 'anthropic answer',
    },
  ];
  for (const item of cases) {
    await t.test(item.protocol, async () => {
      const provider = createModelProvider({ endpoint: item.endpoint, protocol: item.protocol, model: 'model', fetchImpl: async () => streamResponse(item.chunks) });
      const result = await provider.stream({ messages: [{ role: 'user', content: 'Explain.' }] });
      assert.deepEqual(result, { ok: true, text: item.expected, protocol: item.protocol, model: 'model' });
    });
  }
});

test('model provider accepts a non-streaming JSON fallback when a proxy ignores stream mode', async () => {
  let request;
  const provider = createModelProvider({
    endpoint: 'https://api.example.test/v1', model: 'model',
    fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return successResponse({ choices: [{ message: { content: 'fallback answer' } }] });
    },
  });
  const deltas = [];
  const result = await provider.stream({ messages: [{ role: 'user', content: 'Explain.' }], onDelta: (text) => deltas.push(text) });
  assert.equal(request.stream, true);
  assert.deepEqual(deltas, ['fallback answer']);
  assert.equal(result.text, 'fallback answer');
});
