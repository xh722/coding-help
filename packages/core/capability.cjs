'use strict';

const { buildInterviewReview } = require('./review.cjs');

function average(values) {
  if (!values.length) return 0;
  return Math.round(values.reduce((total, value) => total + value, 0) / values.length);
}

function buildCapabilityDashboard(sessions = []) {
  const safeSessions = Array.isArray(sessions) ? sessions.filter((session) => session && typeof session === 'object') : [];
  const reviews = safeSessions.map((session) => buildInterviewReview(session));
  const scoreKeys = ['clarity', 'structure', 'technicalDepth', 'resilience', 'overall'];
  const scores = Object.fromEntries(scoreKeys.map((key) => [key, average(reviews.map((review) => Number(review.scores?.[key]) || 0))]));
  const categoryBreakdown = {};
  let questionCount = 0;
  let codingAnswerCount = 0;
  let modelComparisonCount = 0;
  let errorCount = 0;
  for (const review of reviews) {
    questionCount += review.questionCount;
    codingAnswerCount += review.codingAnswerCount;
    modelComparisonCount += review.modelComparisonCount;
    errorCount += review.errorCount;
    for (const [category, count] of Object.entries(review.categoryBreakdown || {})) categoryBreakdown[category] = (categoryBreakdown[category] || 0) + count;
  }
  const focusAreas = [];
  if (!safeSessions.length) focusAreas.push('完成一次练习后再生成能力趋势。');
  else {
    const labels = { clarity: '表达清晰度', structure: '回答结构', technicalDepth: '技术深度', resilience: '临场稳定性' };
    for (const key of ['clarity', 'structure', 'technicalDepth', 'resilience'].sort((left, right) => scores[left] - scores[right])) {
      if (scores[key] < 70) focusAreas.push(`优先练习${labels[key]}，当前平均 ${scores[key]}/100。`);
    }
    if (!categoryBreakdown.behavioral) focusAreas.push('补充行为题练习，用 STAR 结构准备真实经历。');
    if (!codingAnswerCount) focusAreas.push('补充 Coding 题，固定复杂度、边界和取舍检查。');
    if (!focusAreas.length) focusAreas.push('保持练习频率，继续用量化结果支撑回答。');
  }
  return {
    sessionCount: safeSessions.length,
    questionCount,
    codingAnswerCount,
    modelComparisonCount,
    errorCount,
    categoryBreakdown,
    scores,
    focusAreas: focusAreas.slice(0, 6),
    trend: reviews.map((review, index) => ({
      sessionId: review.sessionId,
      title: review.title,
      startedAt: Number.isFinite(safeSessions[index]?.startedAt) ? safeSessions[index].startedAt : null,
      overall: review.scores.overall,
      questionCount: review.questionCount,
    })).sort((left, right) => (left.startedAt || 0) - (right.startedAt || 0)).slice(-12),
  };
}

module.exports = { buildCapabilityDashboard };
