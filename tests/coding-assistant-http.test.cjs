'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHttpCodingAssistant } = require('../packages/providers/coding-assistant-http.cjs');

test('coding assistant sends OCR text and normalizes structured answers', async () => {
  let request;
  const assistant = createHttpCodingAssistant({
    endpoint: 'https://assistant.example.test/v1/coding',
    apiKey: 'secret-key',
    model: 'coding-model',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ output: {
        title: 'Two sum',
        summary: 'Use a hash map to find the complement.',
        approach: ['Store visited values', 'Look up each complement'],
        code: 'function twoSum(nums, target) {}',
        language: 'javascript',
        complexity: { time: 'O(n)', space: 'O(n)' },
        edgeCases: ['Duplicate values'],
        followUps: ['Can memory be reduced?'],
      } }), { status: 200 });
    },
  });
  const result = await assistant.analyze({ text: 'Given an array...', language: 'javascript' });

  assert.equal(request.url, 'https://assistant.example.test/v1/coding');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.authorization, 'Bearer secret-key');
  assert.equal(request.body.type, 'coding-assistant');
  assert.equal(request.body.source, 'screen-ocr');
  assert.equal(request.body.problemText, 'Given an array...');
  assert.equal(request.body.language, 'javascript');
  assert.equal(request.body.model, 'coding-model');
  assert.equal('screenshot' in request.body, false);
  assert.equal('audio' in request.body, false);
  assert.equal(result.title, 'Two sum');
  assert.deepEqual(result.approach, ['Store visited values', 'Look up each complement']);
  assert.deepEqual(result.complexity, { time: 'O(n)', space: 'O(n)' });
  assert.equal(result.code, 'function twoSum(nums, target) {}');
});

test('coding assistant includes only bounded selected knowledge context', async () => {
  let request;
  const assistant = createHttpCodingAssistant({
    endpoint: 'https://assistant.example.test/v1/coding',
    fetchImpl: async (_url, options) => {
      request = JSON.parse(options.body);
      return new Response(JSON.stringify({ output: { summary: 'Use a map.', code: 'solve();' } }), { status: 200 });
    },
  });
  await assistant.analyze({
    text: 'Given an array, return the duplicate.',
    knowledgeContext: '[project-notes.md]\nUse a map for idempotency.',
  });
  assert.equal(request.knowledgeContext, '[project-notes.md]\nUse a map for idempotency.');
  assert.doesNotMatch(JSON.stringify(request), /sourcePath|apiKey|screenshot|audio/i);
});

test('coding assistant accepts JSON content returned by a chat response', async () => {
  const assistant = createHttpCodingAssistant({
    endpoint: 'https://assistant.example.test/v1/coding',
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: 'Use BFS.', code: 'bfs();' }) } }] }), { status: 200 }),
  });
  assert.deepEqual(await assistant.analyze({ text: 'Graph problem' }), { summary: 'Use BFS.', code: 'bfs();' });
});

test('coding assistant auto-detects an OpenAI-compatible chat completions endpoint', async () => {
  let request;
  const assistant = createHttpCodingAssistant({
    endpoint: 'https://api.example.test/v1/chat/completions', apiKey: 'secret-key', model: 'coding-model',
    fetchImpl: async (_url, options) => { request = JSON.parse(options.body); return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ summary: 'Use a set.', code: 'return solve();' }) } }] }), { status: 200 }); },
  });
  const result = await assistant.analyze({ text: 'Given an array, return the duplicate.', language: 'javascript', knowledgeContext: 'resume.md\nUsed a hash map.' });
  assert.equal(request.model, 'coding-model');
  assert.equal(Array.isArray(request.messages), true);
  assert.match(request.messages.at(-1).content, /Given an array/);
  assert.match(request.messages.at(-1).content, /Used a hash map/);
  assert.equal('type' in request, false);
  assert.equal(result.summary, 'Use a set.');
});

test('coding assistant uses OpenAI Responses through the shared model provider', async () => {
  let request;
  const assistant = createHttpCodingAssistant({
    endpoint: 'https://api.example.test/v1', protocol: 'openai-responses', apiKey: 'secret-key', model: 'reasoner',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ output_text: JSON.stringify({ summary: 'Use a monotonic stack.', code: 'solve();' }) }), { status: 200 });
    },
  });
  const result = await assistant.analyze({ text: 'Next greater element', language: 'javascript' });
  assert.equal(request.url, 'https://api.example.test/v1/responses');
  assert.equal(request.options.headers.authorization, 'Bearer secret-key');
  assert.equal(request.body.model, 'reasoner');
  assert.equal(request.body.input[0].role, 'user');
  assert.match(request.body.input[0].content[0].text, /Next greater element/);
  assert.equal(result.summary, 'Use a monotonic stack.');
});

test('coding assistant preserves shared provider error codes for actionable UI feedback', async () => {
  const assistant = createHttpCodingAssistant({
    endpoint: 'https://api.example.test/v1', protocol: 'openai-chat', apiKey: 'secret-key', model: 'coding-model',
    fetchImpl: async () => new Response('unauthorized', { status: 401 }),
  });
  await assert.rejects(() => assistant.analyze({ text: 'Given an array, return the duplicate.' }), (error) => {
    assert.equal(error?.code, 'MODEL_AUTH_FAILED');
    assert.equal(error?.message, 'Model authentication failed. Check the API key.');
    return true;
  });
});

test('coding assistant exposes structured completion streaming through the shared model provider', async () => {
  const encoder = new TextEncoder();
  const assistant = createHttpCodingAssistant({
    endpoint: 'https://api.example.test/v1', protocol: 'openai-chat', model: 'coding-model',
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(encoder.encode('data: {"choices":[{"delta":{"content":"{\\"summary\\":\\"Use a set.\\",\\"code\\":\\"solve();\\"}"}}]}\n\n'));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } }),
  });
  const deltas = [];
  const result = await assistant.analyzeStream({ text: 'Find a duplicate.', onDelta: (text) => deltas.push(text) });
  assert.equal(deltas.length, 1);
  assert.deepEqual(result, { summary: 'Use a set.', code: 'solve();' });
});

test('coding assistant rejects invalid endpoints and empty prompts', async () => {
  assert.throws(() => createHttpCodingAssistant({ endpoint: 'file:///tmp/coding' }), /HTTP URL/i);
  assert.throws(() => createHttpCodingAssistant({ endpoint: 'https://user:pass@example.test/coding' }), /credentials/i);
  const assistant = createHttpCodingAssistant({ endpoint: 'https://assistant.example.test/v1/coding' });
  await assert.rejects(() => assistant.analyze({ text: '   ' }), /problem text/i);
});

test('coding assistant forwards cancellation to an OpenAI-compatible legacy endpoint', async () => {
  const controller = new AbortController();
  let requestSignal;
  const assistant = createHttpCodingAssistant({
    endpoint: 'https://assistant.example.test/v1/coding',
    fetchImpl: async (_url, options) => {
      requestSignal = options.signal;
      await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true }));
      return new Response('{}', { status: 200 });
    },
  });
  const pending = assistant.analyze({ text: 'Given an array, return the duplicate.', signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, (error) => error?.name === 'AbortError');
  assert.equal(requestSignal.aborted, true);
});
