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
  assert.equal(review.questionGroups.length, 1);
  assert.deepEqual(review.questionGroups[0], {
    questionNumber: 1,
    category: 'technical',
    label: '技术题',
    hasFinalAnswer: true,
    coachingSuggestionCount: 1,
    codingAnswerCount: 1,
    modelComparisonCount: 1,
    knowledgeSourceCount: 0,
    errorCount: 1,
    errorCodes: ['audio.error', 'DEVICE_LOST'],
    weakPoints: ['本题过程中出现设备或模型错误。'],
    nextSteps: ['复盘录音、设备或模型错误，下一次练习前先完成环境检查。'],
  });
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
  assert.deepEqual(review.questionGroups, []);
  assert.deepEqual(review.scores, { clarity: 0, structure: 0, technicalDepth: 0, resilience: 0, overall: 0 });
});

test('interview review groups multiple questions and exposes only bounded metadata', () => {
  const review = buildInterviewReview({
    id: 'session-2',
    events: [
      { type: 'transcript.final', text: 'Tell me about a conflict you resolved.', timestamp: 100 },
      { type: 'interview.question-detected', category: 'behavioral', label: '行为题', timestamp: 101 },
      { type: 'suggestion', category: 'behavioral', text: 'private coaching', timestamp: 102, knowledgeSources: [{ title: 'resume.md', sourceName: 'resume.md' }] },
      { type: 'transcript.final', text: 'How would you design a rate limiter?', timestamp: 200 },
      { type: 'interview.question-detected', category: 'technical', label: '技术题', timestamp: 201 },
      { type: 'coding-answer.result', code: 'private code', timestamp: 202, knowledgeSources: [{ title: 'notes.md', sourceName: 'notes.md' }] },
      { type: 'coding-answer.failed', code: 'MODEL_TIMEOUT', timestamp: 203 },
    ],
  });

  assert.equal(review.questionCount, 2);
  assert.equal(review.questionGroups.length, 2);
  assert.equal(review.questionGroups[0].category, 'behavioral');
  assert.equal(review.questionGroups[0].hasFinalAnswer, true);
  assert.equal(review.questionGroups[0].coachingSuggestionCount, 1);
  assert.equal(review.questionGroups[0].knowledgeSourceCount, 1);
  assert.equal(review.questionGroups[1].category, 'technical');
  assert.equal(review.questionGroups[1].codingAnswerCount, 1);
  assert.deepEqual(review.questionGroups[1].errorCodes, ['coding-answer.failed', 'MODEL_TIMEOUT']);
  assert.match(review.questionGroups[1].weakPoints[0], /错误/);
  assert.doesNotMatch(JSON.stringify(review), /conflict you resolved|rate limiter|private coaching|private code|resume\.md|notes\.md/);
});

test('interview review falls back to transcript boundaries when detection events are unavailable', () => {
  const review = buildInterviewReview({
    id: 'session-3',
    events: [
      { type: 'transcript.final', text: 'first private question', timestamp: 100 },
      { type: 'suggestion', category: 'project', label: '项目题', text: 'private suggestion', timestamp: 101 },
      { type: 'transcript.final', text: 'second private question', timestamp: 200 },
    ],
  });

  assert.equal(review.questionGroups.length, 2);
  assert.equal(review.questionGroups[0].category, 'project');
  assert.equal(review.questionGroups[0].hasFinalAnswer, true);
  assert.equal(review.questionGroups[1].category, 'generic');
  assert.equal(review.questionGroups[1].hasFinalAnswer, false);
  assert.doesNotMatch(JSON.stringify(review), /first private question|second private question|private suggestion/);
});

test('interview review treats repeated detection events as question boundaries and sanitizes labels', () => {
  const review = buildInterviewReview({
    id: 'session-4',
    events: [
      { type: 'interview.question-detected', category: 'behavioral', label: '行为题', timestamp: 100 },
      { type: 'suggestion', text: 'first private suggestion', timestamp: 101 },
      { type: 'interview.question-detected', category: 'technical', label: '技术题', timestamp: 200 },
      { type: 'suggestion', label: 'private model label', text: 'second private suggestion', timestamp: 201 },
    ],
  });

  assert.equal(review.questionGroups.length, 2);
  assert.deepEqual(review.questionGroups.map((group) => group.category), ['behavioral', 'technical']);
  assert.deepEqual(review.questionGroups.map((group) => group.label), ['行为题', '技术题']);
  assert.doesNotMatch(JSON.stringify(review), /private model label|private suggestion/);
});
