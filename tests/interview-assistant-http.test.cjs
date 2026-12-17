'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHttpInterviewAssistant } = require('../packages/providers/interview-assistant-http.cjs');

test('HTTP interview assistant sends structured transcript context and accepts output objects', async () => {
  let request;
  const assistant = createHttpInterviewAssistant({
    endpoint: 'https://assistant.example.test/v1/suggest', apiKey: 'secret-key', model: 'interview-model',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ output: { text: '先说结论，再说明取舍。', followUps: ['如何验证？'] } }), { status: 200 });
    },
  });
  const result = await assistant.suggest({
    text: '如何设计一个高并发服务？',
    analysis: { category: 'technical', framework: ['澄清约束', '给出方案'] },
    context: { language: 'zh', knowledgeContext: '[project.md]\n曾负责高并发服务的限流设计。' },
  });
  assert.equal(request.url, 'https://assistant.example.test/v1/suggest');
  assert.equal(request.options.method, 'POST');
  assert.equal(request.options.headers.authorization, 'Bearer secret-key');
  assert.equal(request.body.type, 'interview-assistant');
  assert.equal(request.body.transcript, '如何设计一个高并发服务？');
  assert.equal(request.body.category, 'technical');
  assert.deepEqual(request.body.framework, ['澄清约束', '给出方案']);
  assert.equal(request.body.language, 'zh');
  assert.equal(request.body.model, 'interview-model');
  assert.equal(request.body.knowledgeContext, '[project.md]\n曾负责高并发服务的限流设计。');
  assert.equal(result.text, '先说结论，再说明取舍。');
});

test('HTTP interview assistant auto-detects an OpenAI-compatible chat completions endpoint', async () => {
  let request;
  const assistant = createHttpInterviewAssistant({
    endpoint: 'https://api.example.test/v1/chat/completions', apiKey: 'secret-key', model: 'interview-model',
    fetchImpl: async (_url, options) => { request = JSON.parse(options.body); return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ text: '先给结论，再说明取舍。' }) } }] }), { status: 200 }); },
  });
  const result = await assistant.suggest({ text: '如何设计缓存？', analysis: { category: 'technical', framework: ['约束', '方案'] }, context: { language: 'zh', knowledgeContext: 'project.md\n使用 Redis 做缓存。' } });
  assert.equal(request.model, 'interview-model');
  assert.equal(Array.isArray(request.messages), true);
  assert.match(request.messages.at(-1).content, /如何设计缓存/);
  assert.match(request.messages.at(-1).content, /使用 Redis 做缓存/);
  assert.equal('type' in request, false);
  assert.equal(result.text, '先给结论，再说明取舍。');
});

test('HTTP interview assistant uses Anthropic Messages through the shared model provider', async () => {
  let request;
  const assistant = createHttpInterviewAssistant({
    endpoint: 'https://api.example.test/v1', protocol: 'anthropic-messages', apiKey: 'secret-key', model: 'claude-test',
    fetchImpl: async (url, options) => {
      request = { url: String(url), options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ content: [{ type: 'text', text: JSON.stringify({ text: '先说结论，再讲取舍。' }) }] }), { status: 200 });
    },
  });
  const result = await assistant.suggest({ text: '如何设计缓存？', analysis: { category: 'technical', framework: ['约束', '方案'] }, context: { language: 'zh' } });
  assert.equal(request.url, 'https://api.example.test/v1/messages');
  assert.equal(request.options.headers['x-api-key'], 'secret-key');
  assert.equal(request.options.headers.authorization, undefined);
  assert.equal(request.body.model, 'claude-test');
  assert.equal(request.body.messages[0].role, 'user');
  assert.match(request.body.messages[0].content, /如何设计缓存/);
  assert.equal(result.text, '先说结论，再讲取舍。');
});

test('HTTP interview assistant exposes streaming text through the shared model provider', async () => {
  const encoder = new TextEncoder();
  const assistant = createHttpInterviewAssistant({
    endpoint: 'https://api.example.test/v1', protocol: 'anthropic-messages', model: 'claude-test',
    fetchImpl: async () => new Response(new ReadableStream({
      start(controller) {
        const payload = JSON.stringify({ delta: { type: 'text_delta', text: JSON.stringify({ text: '结论' }) } });
        controller.enqueue(encoder.encode(`event: content_block_delta\ndata: ${payload}\n\n`));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } }),
  });
  const deltas = [];
  const result = await assistant.suggestStream({ text: '如何设计缓存？', analysis: { category: 'technical', framework: ['约束'] }, context: { language: 'zh' }, onDelta: (text) => deltas.push(text) });
  assert.equal(deltas.length, 1);
  assert.deepEqual(result, { text: '结论' });
});

test('HTTP interview assistant rejects invalid endpoint configuration', () => {
  assert.throws(() => createHttpInterviewAssistant({ endpoint: 'file:///tmp/assistant' }), /HTTP URL/i);
  assert.throws(() => createHttpInterviewAssistant({ endpoint: 'https://user:pass@example.test/suggest' }), /credentials/i);
});
