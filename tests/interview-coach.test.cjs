'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { analyzeInterviewQuestion, createSuggestionProvider } = require('../packages/providers/suggestions.cjs');

test('interview coach classifies behavioral questions and gives a STAR framework', () => {
  const analysis = analyzeInterviewQuestion('请介绍一次你解决团队冲突的经历？');
  assert.equal(analysis.category, 'behavioral');
  assert.equal(analysis.label, '行为题');
  assert.deepEqual(analysis.framework, ['情境', '任务', '行动', '结果']);
  assert.ok(analysis.followUps.includes('你的个人贡献是什么？'));
});

test('interview coach classifies technical questions and surfaces engineering trade-offs', () => {
  const analysis = analyzeInterviewQuestion('如何设计一个高并发的消息队列？');
  assert.equal(analysis.category, 'technical');
  assert.equal(analysis.label, '技术题');
  assert.ok(analysis.followUps.includes('瓶颈和故障时怎么处理？'));
  assert.match(analysis.guidance, /约束|取舍|验证/);
});

test('suggestion provider emits a local coaching suggestion for interview questions', () => {
  const provider = createSuggestionProvider();
  const result = provider.suggest('Tell me about yourself and why you want this role?');
  assert.equal(result.source, 'local');
  assert.equal(result.category, 'motivation');
  assert.match(result.text, /动机题/);
  assert.match(result.text, /岗位/);
  assert.deepEqual(result.followUps, ['为什么是现在？', '你能用哪段经历证明？']);
});

test('generic transcript keeps the existing local fallback contract', () => {
  const provider = createSuggestionProvider();
  assert.deepEqual(provider.suggest('This is a deterministic transcript.'), {
    text: 'Consider explaining: This is a deterministic transcript.',
    source: 'local',
  });
});

test('suggestion provider can use an async model adapter without changing its result contract', async () => {
  const calls = [];
  const provider = createSuggestionProvider({
    remote: {
      suggest: async (request) => { calls.push(request); return { text: '先给结论，再说明取舍。' }; },
    },
  });
  const result = await provider.suggest('如何设计一个可扩展的缓存系统？', { language: 'zh' });
  assert.equal(result.source, 'remote');
  assert.equal(result.category, 'technical');
  assert.equal(result.text, '先给结论，再说明取舍。');
  assert.equal(calls[0].context.language, 'zh');
  assert.deepEqual(calls[0].analysis.framework, ['澄清约束', '给出方案', '说明取舍', '验证边界']);
});

test('configured model adapters receive unclassified final transcript text too', async () => {
  let received;
  const provider = createSuggestionProvider({ remote: { suggest: async (request) => { received = request; return { text: '请补充一个可量化结果。' }; } } });
  const result = await provider.suggest('I improved the deployment process.');
  assert.equal(result.source, 'remote');
  assert.equal(received.text, 'I improved the deployment process.');
  assert.equal(received.analysis.category, 'generic');
});

test('streaming model failure is marked when the provider falls back locally', async () => {
  const provider = createSuggestionProvider({
    remote: { suggestStream: async () => { throw new Error('provider unavailable'); } },
  });
  const result = await provider.suggestStream('如何设计一个可扩展的缓存系统？');
  assert.equal(result.source, 'local');
  assert.equal(result.fallback, true);
  assert.equal(result.fallbackCode, 'MODEL_UNAVAILABLE');
});
