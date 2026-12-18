'use strict';

const MAX_RESUME_CHARS = 30000;
const ACTION_VERBS = new Set(['built', 'designed', 'developed', 'led', 'improved', 'reduced', 'increased', 'launched', 'automated', 'migrated', 'owned', '优化', '负责', '搭建', '设计', '提升', '降低']);

function normalizeText(value, label, max = MAX_RESUME_CHARS) {
  const text = typeof value === 'string' ? value.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim() : '';
  if (!text) throw new TypeError(`${label} is required.`);
  if (text.length > max) throw new RangeError(`${label} is too long.`);
  return text;
}

function terms(value) {
  return [...new Set(String(value || '').toLowerCase().match(/[a-z][a-z0-9+#.-]{1,30}/g) || [])];
}

function optimizeResume({ text, targetRole = '' } = {}) {
  const resumeText = normalizeText(text, 'Resume text');
  const role = typeof targetRole === 'string' ? targetRole.trim().slice(0, 160) : '';
  const lines = resumeText.split('\n').map((line) => line.trim()).filter(Boolean);
  const bullets = lines.filter((line) => /^[-*•]/.test(line));
  const metricPattern = /(?:\d+(?:\.\d+)?\s*%|\$\s*\d|\b\d+(?:\.\d+)?\s*(?:ms|s|m|k|million|万|亿|人|次|个))/i;
  const metricsCount = lines.filter((line) => metricPattern.test(line)).length;
  const actionVerbCount = bullets.filter((line) => ACTION_VERBS.has((line.replace(/^[-*•]\s*/, '').split(/\s+/)[0] || '').toLowerCase())).length;
  const detectedKeywords = terms(resumeText).filter((term) => term.length > 2).slice(0, 24);
  const roleKeywords = terms(role).filter((term) => term.length > 2);
  const missingKeywords = roleKeywords.filter((term) => !detectedKeywords.includes(term)).slice(0, 12);
  const suggestions = [];
  if (metricsCount < Math.max(1, Math.ceil(lines.length / 8))) suggestions.push('为每段核心经历补充可验证指标，例如延迟、成本、规模、稳定性或交付周期。');
  if (actionVerbCount < Math.max(1, Math.ceil(bullets.length / 2))) suggestions.push('把职责描述改成“动作 + 技术手段 + 结果”，减少“负责、参与、协助”等弱动词。');
  if (bullets.length < 3) suggestions.push('把项目经历拆成 3—5 条短 bullet，每条只表达一个结果。');
  if (missingKeywords.length) suggestions.push(`结合目标岗位补充可被验证的关键词：${missingKeywords.join(', ')}。`);
  if (!suggestions.length) suggestions.push('结构和证据基础较好，继续针对目标岗位压缩重复内容并突出影响范围。');
  const rewritePlan = bullets.slice(0, 6).map((line, index) => `Bullet ${index + 1}: 用“动作 → 技术/范围 → 结果/指标 → 影响”重写。`);
  if (!rewritePlan.length) rewritePlan.push('先把项目经历拆成结果导向的 bullet，再逐条补充技术和指标。');
  const score = Math.max(0, Math.min(100, Math.round(45 + Math.min(25, metricsCount * 12) + Math.min(20, actionVerbCount * 8) + (bullets.length >= 3 ? 10 : 0))));
  return {
    ok: true,
    targetRole: role,
    score,
    sectionsDetected: [...new Set(lines.filter((line) => /^#{1,3}\s|^[A-Z][A-Z\s&/-]{3,}$/.test(line)).map((line) => line.replace(/^#+\s*/, '').slice(0, 60)))].slice(0, 12),
    bulletCount: bullets.length,
    metricsCount,
    actionVerbCount,
    detectedKeywords,
    missingKeywords,
    suggestions: suggestions.slice(0, 6),
    rewritePlan: rewritePlan.slice(0, 6),
  };
}

module.exports = { MAX_RESUME_CHARS, optimizeResume };
