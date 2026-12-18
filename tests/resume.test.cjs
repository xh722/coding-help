'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { optimizeResume } = require('../packages/core/resume.cjs');

test('resume optimizer identifies evidence, metrics, and target role keywords', () => {
  const result = optimizeResume({
    targetRole: 'Senior Backend Engineer',
    text: '# Experience\n\n- Built a payment service with PostgreSQL\n- Improved latency by 35%\n\n# Skills\nNode.js, PostgreSQL, AWS',
  });
  assert.equal(result.ok, true);
  assert.equal(result.targetRole, 'Senior Backend Engineer');
  assert.equal(result.metricsCount, 1);
  assert.ok(result.detectedKeywords.includes('postgresql'));
  assert.ok(result.suggestions.length > 0);
  assert.ok(result.rewritePlan.length > 0);
  assert.equal(JSON.stringify(result).includes('payment service'), false);
});

test('resume optimizer rejects empty or oversized input', () => {
  assert.throws(() => optimizeResume({ text: '   ' }), /resume text/i);
  assert.throws(() => optimizeResume({ text: 'x'.repeat(30001) }), /too long/i);
});
