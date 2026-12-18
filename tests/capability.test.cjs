'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCapabilityDashboard } = require('../packages/core/capability.cjs');

test('capability dashboard aggregates session reviews without returning transcript text', () => {
  const dashboard = buildCapabilityDashboard([
    {
      id: 'session-1',
      metadata: { title: 'First practice' },
      startedAt: 100,
      stoppedAt: 1100,
      events: [
        { type: 'transcript.final', text: 'private answer text' },
        { type: 'interview.question-detected', category: 'technical', label: 'Technical' },
        { type: 'suggestion', text: 'private suggestion text' },
      ],
    },
    {
      id: 'session-2',
      metadata: { title: 'Coding practice' },
      startedAt: 2000,
      stoppedAt: 4000,
      events: [
        { type: 'interview.question-detected', category: 'project', label: 'Project' },
        { type: 'coding-answer.result', code: 'private code' },
        { type: 'coding-answer.comparison', variants: [] },
      ],
    },
  ]);

  assert.equal(dashboard.sessionCount, 2);
  assert.equal(dashboard.questionCount, 2);
  assert.equal(dashboard.codingAnswerCount, 1);
  assert.deepEqual(dashboard.categoryBreakdown, { technical: 1, project: 1 });
  assert.equal(dashboard.trend.length, 2);
  assert.equal(JSON.stringify(dashboard).includes('private answer text'), false);
  assert.equal(JSON.stringify(dashboard).includes('private code'), false);
  assert.ok(dashboard.focusAreas.length > 0);
});

test('empty capability dashboard gives actionable next steps', () => {
  const dashboard = buildCapabilityDashboard([]);
  assert.equal(dashboard.sessionCount, 0);
  assert.equal(dashboard.scores.overall, 0);
  assert.ok(dashboard.focusAreas.some((item) => /practice|练习/i.test(item)));
});
