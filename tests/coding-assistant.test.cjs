'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createCodingAssistantProvider, detectCodingProblem, normalizeProblemText } = require('../packages/providers/coding-assistant.cjs');

test('coding detector identifies common problem signals without retaining excess whitespace', () => {
  const text = normalizeProblemText('  Given an array.\r\n\r\n\r\nInput: nums\nOutput: indices\nConstraints: n <= 10^5  ');
  const detection = detectCodingProblem(text);
  assert.equal(text, 'Given an array.\n\nInput: nums\nOutput: indices\nConstraints: n <= 10^5');
  assert.equal(detection.isCodingProblem, true);
  assert.equal(detection.confidence, 'medium');
  assert.deepEqual(detection.signals, ['input-output', 'constraints']);
});

test('coding provider gives a local configuration result when no remote model exists', async () => {
  const provider = createCodingAssistantProvider();
  const result = await provider.analyze({ text: 'Given an array, return the maximum subarray sum. Constraints: n <= 10^5.' });
  assert.equal(result.ok, false);
  assert.equal(result.code, 'CODING_ASSISTANT_UNAVAILABLE');
  assert.equal(result.status, 'unconfigured');
});

test('coding provider passes detection context and normalizes remote answer fields', async () => {
  let request;
  const provider = createCodingAssistantProvider({ remote: { analyze: async (value) => { request = value; return { summary: 'Use a monotonic stack.', approach: 'Scan from right to left.', code: 'return answer;', complexity: { time: 'O(n)', space: 'O(n)' } }; } } });
  const result = await provider.analyze({ text: 'Given an array, return the next greater element. Input and output are defined. Constraints: n <= 100.', language: 'python', knowledgeContext: 'resume.md\nUsed a monotonic stack.' });
  assert.equal(request.source, 'screen-ocr');
  assert.equal(request.language, 'python');
  assert.equal(request.knowledgeContext, 'resume.md\nUsed a monotonic stack.');
  assert.equal(request.detection.isCodingProblem, true);
  assert.deepEqual(result.approach, ['Scan from right to left.']);
  assert.equal(result.source, 'remote');
  assert.equal(result.ok, true);
});

test('coding provider forwards streaming deltas and normalizes the final answer', async () => {
  const deltas = [];
  const provider = createCodingAssistantProvider({ remote: {
    analyzeStream: async (value) => {
      value.onDelta('partial');
      return { summary: 'Streamed answer', code: 'solve();' };
    },
  } });
  const result = await provider.analyzeStream({ text: 'Given an array, return the duplicate. Input and output are defined. Constraints: n <= 100.', onDelta: (text) => deltas.push(text) });
  assert.deepEqual(deltas, ['partial']);
  assert.equal(result.summary, 'Streamed answer');
  assert.equal(result.source, 'remote');
});

test('coding provider forwards cancellation to non-streaming remotes', async () => {
  const controller = new AbortController();
  let receivedSignal;
  const provider = createCodingAssistantProvider({ remote: {
    analyze: async ({ signal }) => {
      receivedSignal = signal;
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      });
      return { summary: 'never returned' };
    },
  } });
  const pending = provider.analyze({ text: 'Given an array, return the duplicate. Input and output are defined. Constraints: n <= 100.', signal: controller.signal });
  controller.abort();
  const result = await pending;
  assert.equal(receivedSignal, controller.signal);
  assert.deepEqual({ ok: result.ok, code: result.code, status: result.status }, { ok: false, code: 'CODING_ASSISTANT_CANCELLED', status: 'cancelled' });
});

test('coding provider preserves safe remote failure codes and messages for the dashboard', async () => {
  const provider = createCodingAssistantProvider({ remote: {
    analyze: async () => { throw Object.assign(new Error('Model authentication failed. Check the API key.'), { code: 'MODEL_AUTH_FAILED' }); },
  } });
  const result = await provider.analyze({ text: 'Given an array, return the duplicate. Input and output are defined. Constraints: n <= 100.' });
  assert.deepEqual({ ok: result.ok, code: result.code, status: result.status, text: result.text }, {
    ok: false,
    code: 'MODEL_AUTH_FAILED',
    status: 'unavailable',
    text: 'Model authentication failed. Check the API key.',
  });
});
