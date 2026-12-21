'use strict';

const MAX_PROBLEM_CHARS = 32768;
const CODING_SIGNALS = [
  ['algorithm', /algorithm|算法|数据结构|复杂度|complexity/i],
  ['input-output', /input|output|输入|输出|return|返回|给定|given/i],
  ['constraints', /constraint|限制|约束|范围|1\s*[≤<]|10\^|10\^\d/i],
  ['examples', /example|示例|样例|输入[：:]|输出[：:]/i],
  ['code-syntax', /leetcode|coding problem|function\s+\w+|class\s+\w+|def\s+\w+|public\s+static|编程题|代码题/i],
];

function normalizeProblemText(text) {
  return String(text || '').replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_PROBLEM_CHARS);
}

function detectCodingProblem(text) {
  const normalized = normalizeProblemText(text);
  const signals = CODING_SIGNALS.filter(([, pattern]) => pattern.test(normalized)).map(([name]) => name);
  const isCodingProblem = signals.length >= 2 || (signals.includes('code-syntax') && normalized.length > 40);
  return { isCodingProblem, confidence: signals.length >= 4 ? 'high' : signals.length >= 2 ? 'medium' : 'low', signals };
}

function localResult(problemText, detection, status = 'unconfigured') {
  if (!detection.isCodingProblem) return { ok: false, code: 'NOT_CODING_PROBLEM', status, detection, text: '屏幕文字未明显识别为 Coding 题，请把题目主体放大后重试。' };
  return { ok: false, code: 'CODING_ASSISTANT_UNAVAILABLE', status, detection, text: '已识别为 Coding 题，但尚未配置 Coding 模型 API。配置 CODING_HELP_CODING_URL 后可生成思路、代码和复杂度分析。' };
}

function failureResult(error, detection, signal) {
  if (signal?.aborted || error?.name === 'AbortError') return { ok: false, code: 'CODING_ASSISTANT_CANCELLED', status: 'cancelled', detection, text: '模型回答生成已停止。' };
  const code = typeof error?.code === 'string' && /^[A-Z0-9_.-]{1,80}$/.test(error.code) ? error.code : 'CODING_ASSISTANT_UNAVAILABLE';
  const message = typeof error?.message === 'string' && error.message.trim() ? error.message.trim().slice(0, 240) : '模型服务暂时不可用，请检查连接设置后重试。';
  return { ok: false, code, status: 'unavailable', detection, text: message };
}

function normalizeRemoteResult(value, detection) {
  const result = value && typeof value === 'object' ? value : { text: String(value || '') };
  const text = String(result.text || result.answer || result.solution || result.output_text || '').trim();
  return {
    ok: Boolean(text || result.code || result.approach || result.summary),
    status: 'ready', source: 'remote', detection,
    ...(text ? { text } : {}),
    ...(result.title ? { title: String(result.title) } : {}),
    ...(result.summary ? { summary: String(result.summary) } : {}),
    ...(Array.isArray(result.approach) ? { approach: result.approach.map(String) } : result.approach ? { approach: [String(result.approach)] } : {}),
    ...(result.code ? { code: String(result.code) } : {}),
    ...(result.language ? { language: String(result.language) } : {}),
    ...(result.complexity && typeof result.complexity === 'object' ? { complexity: { time: String(result.complexity.time || ''), space: String(result.complexity.space || '') } } : {}),
    ...(Array.isArray(result.edgeCases) ? { edgeCases: result.edgeCases.map(String) } : {}),
    ...(Array.isArray(result.followUps) ? { followUps: result.followUps.map(String) } : {}),
  };
}

function createCodingAssistantProvider({ remote } = {}) {
  const provider = {
    analyze({ text, language, source = 'screen-ocr', knowledgeContext, signal } = {}) {
      const problemText = normalizeProblemText(text);
      const detection = detectCodingProblem(problemText);
      if (typeof remote?.analyze !== 'function') return localResult(problemText, detection, 'unconfigured');
      if (!problemText) return localResult(problemText, detection, 'local');
      return Promise.resolve(remote.analyze({ text: problemText, language, source, detection, knowledgeContext, signal }))
        .then((result) => normalizeRemoteResult(result, detection))
        .catch((error) => failureResult(error, detection, signal));
    },
    analyzeStream({ text, language, source = 'screen-ocr', knowledgeContext, onDelta, signal } = {}) {
      const problemText = normalizeProblemText(text);
      const detection = detectCodingProblem(problemText);
      if (typeof remote?.analyzeStream !== 'function') return provider.analyze({ text: problemText, language, source, knowledgeContext, signal });
      if (!problemText) return localResult(problemText, detection, 'local');
      return Promise.resolve(remote.analyzeStream({ text: problemText, language, source, detection, knowledgeContext, onDelta, signal }))
        .then((result) => normalizeRemoteResult(result, detection))
        .catch((error) => failureResult(error, detection, signal));
    },
  };
  return provider;
}

module.exports = { MAX_PROBLEM_CHARS, createCodingAssistantProvider, detectCodingProblem, normalizeProblemText };
