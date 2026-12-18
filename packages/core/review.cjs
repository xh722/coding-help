'use strict';

function clamp(value, minimum = 0, maximum = 100) {
  return Math.max(minimum, Math.min(maximum, Math.round(value)));
}

const CATEGORY_LABELS = Object.freeze({
  behavioral: '行为题',
  project: '项目题',
  technical: '技术题',
  coding: 'Coding',
  'open-question': '开放题',
  generic: '开放内容',
});

function normalizeCategory(value) {
  return typeof value === 'string' && Object.hasOwn(CATEGORY_LABELS, value) ? value : 'generic';
}

function addUniqueBounded(values, value, limit = 6) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_.-]{1,80}$/.test(value) || values.includes(value) || values.length >= limit) return;
  values.push(value.slice(0, 80));
}

function createQuestionGroup(questionNumber) {
  return {
    questionNumber,
    category: 'generic',
    label: CATEGORY_LABELS.generic,
    hasFinalAnswer: false,
    coachingSuggestionCount: 0,
    codingAnswerCount: 0,
    modelComparisonCount: 0,
    knowledgeSourceCount: 0,
    errorCount: 0,
    errorCodes: [],
    weakPoints: [],
    nextSteps: [],
    _detected: false,
    _transcriptCount: 0,
    _knowledgeKeys: new Set(),
  };
}

function setQuestionCategory(group, category, label) {
  const normalized = normalizeCategory(category);
  if (group.category !== 'generic' && normalized === 'generic') return;
  group.category = normalized;
  group.label = CATEGORY_LABELS[normalized] || CATEGORY_LABELS.generic;
}

function addEventKnowledgeSources(group, event) {
  if (Number.isFinite(event.knowledgeSourceCount) && event.knowledgeSourceCount > 0) {
    group.knowledgeSourceCount = Math.min(8, group.knowledgeSourceCount + Math.floor(event.knowledgeSourceCount));
  }
  if (!Array.isArray(event.knowledgeSources)) return;
  for (const source of event.knowledgeSources) {
    if (!source || typeof source !== 'object') continue;
    const key = `${typeof source.title === 'string' ? source.title : ''}\u0000${typeof source.sourceName === 'string' ? source.sourceName : ''}`;
    if (!key.replace(/\u0000/g, '')) continue;
    if (group._knowledgeKeys.has(key)) continue;
    group._knowledgeKeys.add(key);
    group.knowledgeSourceCount += 1;
  }
}

function applyEventToQuestionGroup(group, event) {
  if (event.type === 'interview.question-detected') {
    setQuestionCategory(group, event.category, event.label);
    group._detected = true;
    return;
  }
  if (event.type === 'transcript.final') {
    group._transcriptCount += 1;
    return;
  }
  if (event.type === 'suggestion') {
    group.coachingSuggestionCount += 1;
    group.hasFinalAnswer = true;
    setQuestionCategory(group, event.category, event.label);
    addEventKnowledgeSources(group, event);
    return;
  }
  if (event.type === 'coding-answer.result') {
    group.codingAnswerCount += 1;
    group.hasFinalAnswer = true;
    if (group.category === 'generic') setQuestionCategory(group, 'coding');
    addEventKnowledgeSources(group, event);
    return;
  }
  if (event.type === 'coding-answer.comparison') {
    group.modelComparisonCount += 1;
    addEventKnowledgeSources(group, event);
    return;
  }
  if (typeof event.type === 'string' && (event.type.endsWith('.error') || event.type.endsWith('.failed'))) {
    group.errorCount += 1;
    addUniqueBounded(group.errorCodes, event.type);
    addUniqueBounded(group.errorCodes, event.code);
  }
}

function addQuestionGuidance(group) {
  if (group.errorCount) {
    group.weakPoints.push('本题过程中出现设备或模型错误。');
    group.nextSteps.push('复盘录音、设备或模型错误，下一次练习前先完成环境检查。');
  }
  if (!group.hasFinalAnswer) {
    group.weakPoints.push('尚未形成可复盘的最终回答。');
    group.nextSteps.push('先给出明确结论，再补充依据、例子和边界条件。');
  }
  if (group.nextSteps.length) return;
  if (group.category === 'technical' || group.category === 'coding') {
    group.nextSteps.push('检查复杂度、边界条件和失败场景。');
  } else if (group.category === 'behavioral' || group.category === 'project') {
    group.nextSteps.push('补充个人贡献、量化结果和复盘。');
  } else {
    group.nextSteps.push('继续用结论、依据和例子组织回答。');
  }
}

function buildQuestionGroups(events) {
  const ordered = events.map((event, index) => ({ event, index })).sort((left, right) => {
    const leftTime = Number.isFinite(left.event.timestamp) ? left.event.timestamp : left.index;
    const rightTime = Number.isFinite(right.event.timestamp) ? right.event.timestamp : right.index;
    return leftTime - rightTime || left.index - right.index;
  });
  const groups = [];
  let current = null;
  for (const { event } of ordered) {
    if (event.type === 'transcript.final') {
      if (current && current._transcriptCount === 0 && current.coachingSuggestionCount === 0 && current.codingAnswerCount === 0 && current.errorCount === 0) {
        applyEventToQuestionGroup(current, event);
      } else {
        current = createQuestionGroup(groups.length + 1);
        groups.push(current);
        applyEventToQuestionGroup(current, event);
      }
      continue;
    }
    if (event.type === 'interview.question-detected' && current && current._detected && (current._transcriptCount > 0 || current.coachingSuggestionCount > 0 || current.codingAnswerCount > 0 || current.errorCount > 0)) {
      current = createQuestionGroup(groups.length + 1);
      groups.push(current);
    }
    if (!current) {
      current = createQuestionGroup(groups.length + 1);
      groups.push(current);
    }
    applyEventToQuestionGroup(current, event);
  }
  for (const group of groups) {
    addQuestionGuidance(group);
    delete group._detected;
    delete group._transcriptCount;
    delete group._knowledgeKeys;
  }
  return groups;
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
  const questionGroups = buildQuestionGroups(events);
  const categoryBreakdown = {};
  for (const question of questions) {
    const category = normalizeCategory(question.category);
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
      questionGroups,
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
    questionCount: questionGroups.length || questions.length || transcriptFinals.length,
    codingAnswerCount: codingAnswers.length,
    modelComparisonCount: comparisons.length,
    errorCount: errors.length,
    categoryBreakdown,
    questionGroups,
    scores: { clarity, structure, technicalDepth, resilience, overall },
    strengths,
    improvements,
  };
}

module.exports = { buildInterviewReview };
