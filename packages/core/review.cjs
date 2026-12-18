'use strict';

function clamp(value, minimum = 0, maximum = 100) {
  return Math.max(minimum, Math.min(maximum, Math.round(value)));
}

function buildInterviewReview(session = {}) {
  const events = Array.isArray(session.events) ? session.events.filter((event) => event && typeof event === 'object') : [];
  const transcriptFinals = events.filter((event) => event.type === 'transcript.final');
  const questions = events.filter((event) => event.type === 'interview.question-detected');
  const suggestions = events.filter((event) => event.type === 'suggestion');
  const codingAnswers = events.filter((event) => event.type === 'coding-answer.result');
  const comparisons = events.filter((event) => event.type === 'coding-answer.comparison');
  const errors = events.filter((event) => typeof event.type === 'string' && (event.type.endsWith('.error') || event.type.endsWith('.failed')));
  const pauses = events.filter((event) => event.type === 'pause').length;
  const resumes = events.filter((event) => event.type === 'resume').length;
  const startedAt = Number.isFinite(session.startedAt) ? session.startedAt : null;
  const stoppedAt = Number.isFinite(session.stoppedAt) ? session.stoppedAt : null;
  const durationMs = startedAt !== null && stoppedAt !== null && stoppedAt >= startedAt ? stoppedAt - startedAt : 0;
  const categoryBreakdown = {};
  for (const question of questions) {
    const category = typeof question.category === 'string' && question.category ? question.category : 'generic';
    categoryBreakdown[category] = (categoryBreakdown[category] || 0) + 1;
  }

  if (!events.length) {
    return {
      sessionId: typeof session.id === 'string' ? session.id : '',
      title: typeof session.metadata?.title === 'string' ? session.metadata.title : '',
      durationMs,
      questionCount: 0,
      codingAnswerCount: 0,
      modelComparisonCount: 0,
      errorCount: 0,
      categoryBreakdown,
      scores: { clarity: 0, structure: 0, technicalDepth: 0, resilience: 0, overall: 0 },
      strengths: [],
      improvements: ['完成一次练习后再生成复盘，系统会根据问题分类、回答建议和错误事件给出反馈。'],
    };
  }

  const clarity = clamp(45 + Math.min(25, transcriptFinals.length * 5) + Math.min(20, suggestions.length * 4) - errors.length * 8);
  const structure = clamp(40 + Math.min(30, questions.length * 8) + (suggestions.length ? 15 : 0) + (codingAnswers.length ? 10 : 0));
  const technicalDepth = clamp(35 + Math.min(35, codingAnswers.length * 20) + Math.min(20, Object.keys(categoryBreakdown).filter((category) => category === 'technical' || category === 'project').length * 10));
  const resilience = clamp(65 + Math.min(15, (pauses + resumes) * 3) - errors.length * 15);
  const overall = clamp((clarity + structure + technicalDepth + resilience) / 4);
  const strengths = [];
  const improvements = [];
  if (transcriptFinals.length) strengths.push('有可分析的最终回答记录。');
  if (suggestions.length) strengths.push('已使用面试教练反馈，具备复练线索。');
  if (codingAnswers.length) strengths.push('覆盖了技术题或 Coding 题的方案分析。');
  if (comparisons.length) strengths.push('使用了多模型对比，可交叉检查答案质量。');
  if (!suggestions.length) improvements.push('增加面试教练反馈，记录回答框架和追问。');
  if (!codingAnswers.length) improvements.push('补充至少一道技术题，检查复杂度、边界和取舍。');
  if (errors.length) improvements.push('复盘录音、设备或模型错误，下一次练习前先完成环境检查。');
  if (!improvements.length) improvements.push('继续练习，并用更具体的结果和量化指标支撑回答。');

  return {
    sessionId: typeof session.id === 'string' ? session.id : '',
    title: typeof session.metadata?.title === 'string' ? session.metadata.title : '',
    durationMs,
    questionCount: questions.length || transcriptFinals.length,
    codingAnswerCount: codingAnswers.length,
    modelComparisonCount: comparisons.length,
    errorCount: errors.length,
    categoryBreakdown,
    scores: { clarity, structure, technicalDepth, resilience, overall },
    strengths,
    improvements,
  };
}

module.exports = { buildInterviewReview };
