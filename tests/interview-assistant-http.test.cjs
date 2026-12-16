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
    context: { language: 'zh' },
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
  assert.equal(result.text, '先说结论，再说明取舍。');
});

test('HTTP interview assistant rejects invalid endpoint configuration', () => {
  assert.throws(() => createHttpInterviewAssistant({ endpoint: 'file:///tmp/assistant' }), /HTTP URL/i);
  assert.throws(() => createHttpInterviewAssistant({ endpoint: 'https://user:pass@example.test/suggest' }), /credentials/i);
});
