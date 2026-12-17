'use strict';

const CATEGORY_RULES = [
  {
    category: 'motivation',
    label: '动机题',
    patterns: [/why\s+(?:do you want|you want|are you interested in|this|the)\b/i, /why\s+this\s+role/i, /为什么(?:想|要|选择|加入|离开|换|对).*(?:岗位|公司|工作|职位|团队)?/u, /职业规划|期望薪资|离职原因|跳槽原因/u],
    framework: ['当前动机', '岗位匹配', '经历证明'],
    guidance: '结合岗位与公司给出具体动机，用真实经历证明，不要只说成长和平台。',
    followUps: ['为什么是现在？', '你能用哪段经历证明？'],
  },
  {
    category: 'self-introduction',
    label: '自我介绍',
    patterns: [/tell\s+me\s+about\s+yourself/i, /自我介绍|介绍一下你自己|介绍下自己/u],
    framework: ['现在', '过去', '未来'],
    guidance: '按现在—过去—未来组织：当前定位、代表经历、与目标岗位的连接。',
    followUps: ['你的核心优势是什么？', '哪段经历最能证明这个优势？'],
  },
  {
    category: 'behavioral',
    label: '行为题',
    patterns: [/冲突|挑战|失败|困难|压力|团队|沟通|领导|协作|改进|犯错|分歧/u, /conflict|challenge|failure|difficult|pressure|teamwork|communication|leadership|mistake/i],
    framework: ['情境', '任务', '行动', '结果'],
    guidance: '使用 STAR：交代情境和任务，重点讲你的行动，用可量化结果收尾并补充复盘。',
    followUps: ['你的个人贡献是什么？', '如果重来一次会怎么做？'],
  },
  {
    category: 'project',
    label: '项目题',
    patterns: [/项目|负责|技术选型|上线|架构设计|业务目标|需求/u, /project|responsible|technical choice|architecture|requirement|ship/i],
    framework: ['背景', '职责', '关键决策', '结果'],
    guidance: '先说明背景和你的职责，再讲关键决策、取舍、结果与复盘，避免只罗列技术名词。',
    followUps: ['为什么做这个技术选型？', '结果如何衡量？'],
  },
  {
    category: 'technical',
    label: '技术题',
    patterns: [/如何|怎么|为什么|原理|实现|设计|并发|性能|缓存|数据库|算法|复杂度|安全|测试|扩展性/u, /how\s+would|how\s+do|why\s+does|design|implement|concurrency|performance|cache|database|algorithm|complexity|security|testing|scalab/i],
    framework: ['澄清约束', '给出方案', '说明取舍', '验证边界'],
    guidance: '先澄清约束，再给方案、关键取舍、复杂度和验证方式；主动覆盖失败场景和扩展性。',
    followUps: ['瓶颈和故障时怎么处理？', '如何验证方案有效？'],
  },
];

const EMPTY_SUGGESTION = Object.freeze({ text: '', source: 'local' });

function normalizeText(text) {
  return String(text || '').trim().replace(/\s+/g, ' ');
}

function matchesQuestion(text, rule) {
  return rule.patterns.some((pattern) => pattern.test(text));
}

function analyzeInterviewQuestion(text) {
  const normalized = normalizeText(text);
  if (!normalized) return { category: 'generic', label: '开放内容', framework: [], guidance: '', followUps: [] };
  const rule = CATEGORY_RULES.find((candidate) => matchesQuestion(normalized, candidate));
  if (rule) return { category: rule.category, label: rule.label, framework: [...rule.framework], guidance: rule.guidance, followUps: [...rule.followUps] };
  if (/[?？]$/.test(normalized)) {
    return {
      category: 'open-question', label: '开放题', framework: ['复述问题', '给出结论', '补充依据', '举例验证'],
      guidance: '先复述问题确认理解，再给结论、依据和例子；不确定时明确假设。',
      followUps: ['你的判断依据是什么？', '还有哪些边界条件？'],
    };
  }
  return { category: 'generic', label: '开放内容', framework: [], guidance: '', followUps: [] };
}

function buildLocalSuggestion(normalized, analysis) {
  if (!normalized) return EMPTY_SUGGESTION;
  if (analysis.category === 'generic') return { text: `Consider explaining: ${normalized}`, source: 'local' };
  const framework = analysis.framework.join(' → ');
  const followUps = analysis.followUps.join('；');
  return {
    text: `面试辅助 · ${analysis.label}｜回答框架：${framework}；${analysis.guidance} 追问提醒：${followUps}`,
    source: 'local', category: analysis.category, label: analysis.label,
    framework: analysis.framework, followUps: analysis.followUps,
  };
}

function normalizeRemoteSuggestion(result, fallback, analysis) {
  const text = normalizeText(result?.text || result?.suggestion || result?.output_text || result?.message?.content || result?.choices?.[0]?.message?.content);
  if (!text) return fallback;
  return {
    ...fallback, ...result, text, source: 'remote', category: result?.category || analysis.category,
    label: result?.label || analysis.label,
    framework: Array.isArray(result?.framework) ? result.framework.map(String) : fallback.framework,
    followUps: Array.isArray(result?.followUps) ? result.followUps.map(String) : fallback.followUps,
  };
}

function localFallback(fallback) {
  return { ...fallback, fallback: true, fallbackCode: 'MODEL_UNAVAILABLE' };
}

function createSuggestionProvider({ remote } = {}) {
  const provider = {
    suggest(text, context = {}) {
      const normalized = normalizeText(text);
      const analysis = analyzeInterviewQuestion(normalized);
      const fallback = buildLocalSuggestion(normalized, analysis);
      if (!remote?.suggest || !normalized) return fallback;
      return Promise.resolve(remote.suggest({ text: normalized, analysis, context }))
        .then((result) => normalizeRemoteSuggestion(result, fallback, analysis))
        .catch(() => localFallback(fallback));
    },
    suggestStream(text, context = {}, { onDelta, signal } = {}) {
      const normalized = normalizeText(text);
      const analysis = analyzeInterviewQuestion(normalized);
      const fallback = buildLocalSuggestion(normalized, analysis);
      if (!remote?.suggestStream || !normalized) return fallback;
      return Promise.resolve(remote.suggestStream({ text: normalized, analysis, context, onDelta, signal }))
        .then((result) => normalizeRemoteSuggestion(result, fallback, analysis))
        .catch(() => localFallback(fallback));
    },
  };
  return provider;
}

module.exports = { analyzeInterviewQuestion, createSuggestionProvider, normalizeText };
