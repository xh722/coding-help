'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildInterviewReview } = require('../packages/core/review.cjs');

test('interview review summarizes bounded evidence without returning raw transcript content', () => {
  const review = buildInterviewReview({
    id: 'session-1',
    metadata: { title: 'Backend interview' },
    startedAt: 1000,
    stoppedAt: 5000,
    events: [
      { type: 'transcript.final', text: 'Tell me how you debug a production incident.', timestamp: 2000 },
      { type: 'interview.question-detected', category: 'technical', label: '技术题', timestamp: 2001 },
      { type: 'suggestion', text: 'Clarify constraints and explain trade-offs.', source: 'local', timestamp: 2002 },
      { type: 'coding-answer.result', source: 'remote', summary: 'Use a hash map.', timestamp: 3000 },
      { type: 'coding-answer.comparison', variants: [{ model: 'primary' }, { model: 'reviewer' }], timestamp: 3001 },
      { type: 'audio.error', code: 'DEVICE_LOST', timestamp: 4000 },
    ],
  });
  assert.equal(review.sessionId, 'session-1');
  assert.equal(review.questionCount, 1);
  assert.equal(review.codingAnswerCount, 1);
  assert.equal(review.modelComparisonCount, 1);
  assert.equal(review.errorCount, 1);
  assert.equal(review.durationMs, 4000);
  assert.ok(review.scores.overall >= 0 && review.scores.overall <= 100);
  assert.ok(review.strengths.length > 0);
  assert.ok(review.improvements.length > 0);
  assert.doesNotMatch(JSON.stringify(review), /production incident|hash map/);
});

test('interview review handles an empty or malformed session safely', () => {
  const review = buildInterviewReview({ id: 'empty', events: null });
  assert.equal(review.sessionId, 'empty');
  assert.equal(review.questionCount, 0);
  assert.equal(review.durationMs, 0);
  assert.deepEqual(review.scores, { clarity: 0, structure: 0, technicalDepth: 0, resilience: 0, overall: 0 });
});
