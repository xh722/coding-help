'use strict';

const { createModelProvider } = require('./model-provider.cjs');

const DEFAULT_TIMEOUT_MS = 15000;
const MAX_KNOWLEDGE_CONTEXT_CHARS = 6000;

function isChatCompletionsEndpoint(url) {
  return /(?:^|\/)chat\/completions\/?$/i.test(url.pathname);
}

function parseChatContent(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try { return JSON.parse(trimmed); } catch {}
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) {
    try { return JSON.parse(fenced[1]); } catch {}
  }
  return value;
}

function unwrapInterviewResponse(value) {
  const output = value?.output ?? value?.result ?? value?.answer ?? value;
  if (output?.choices?.[0]?.message?.content !== undefined) return parseChatContent(output.choices[0].message.content);
  if (output?.message?.content !== undefined) return parseChatContent(output.message.content);
  if (output?.output_text !== undefined) return parseChatContent(output.output_text);
  return output;
}

function normalizeKnowledgeContext(value) {
  return String(value || '').replace(/\u0000/g, '').trim().slice(0, MAX_KNOWLEDGE_CONTEXT_CHARS);
}

function buildInterviewPrompt(text, analysis, context = {}) {
  const base = `Interview transcript:\n${String(text || '')}\n\nQuestion category: ${analysis?.category || 'generic'}\nAnswer framework: ${(analysis?.framework || []).join(' → ')}\nLanguage: ${context.language || 'unknown'}`;
  const knowledgeContext = normalizeKnowledgeContext(context.knowledgeContext);
  return knowledgeContext ? `${base}\n\nSelected local reference context (use only when relevant):\n${knowledgeContext}` : base;
}

function createHttpInterviewAssistant({ endpoint, apiKey, model, protocol = 'auto', fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof endpoint !== 'string' || !endpoint.trim()) throw new TypeError('Assistant endpoint is required.');
  let url;
  try { url = new URL(endpoint); } catch { throw new TypeError('Assistant endpoint must be a valid URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError('Assistant endpoint must be an HTTP URL without embedded credentials.');
  if (typeof fetchImpl !== 'function') throw new TypeError('An assistant fetch implementation is required.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new TypeError('Invalid assistant timeout.');
  const openAiCompatible = isChatCompletionsEndpoint(url);
  let modelProvider = null;
  try {
    const provider = createModelProvider({ endpoint, apiKey, model, protocol, fetchImpl, timeoutMs });
    if (provider.protocol || protocol !== 'auto') modelProvider = provider;
  } catch (error) {
    if (protocol !== 'auto') throw error;
  }

  const assistant = {
    async suggest({ text, analysis, context = {} } = {}) {
      if (modelProvider) {
        const result = await modelProvider.complete({
          system: 'You are an interview coach. Return a JSON object with text, framework, and followUps. Do not include markdown fences around the JSON.',
          messages: [{ role: 'user', content: buildInterviewPrompt(text, analysis, context) }],
          maxTokens: 1024,
          temperature: 0.2,
        });
        if (!result.ok) throw new Error(result.message || 'Assistant service unavailable.');
        return parseChatContent(result.text);
      }
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const body = openAiCompatible ? {
          model: model || undefined,
          messages: [
            { role: 'system', content: 'You are an interview coach. Return a JSON object with text, framework, and followUps. Do not include markdown fences around the JSON.' },
            { role: 'user', content: `Interview transcript:\n${String(text || '')}\n\nQuestion category: ${analysis?.category || 'generic'}\nAnswer framework: ${(analysis?.framework || []).join(' → ')}\nLanguage: ${context.language || 'unknown'}` },
          ],
        } : {
          type: 'interview-assistant', transcript: String(text || ''), category: analysis?.category || 'generic',
          framework: analysis?.framework || [], language: context.language || null, model: model || undefined,
          ...(normalizeKnowledgeContext(context.knowledgeContext) ? { knowledgeContext: normalizeKnowledgeContext(context.knowledgeContext) } : {}),
        };
        const response = await fetchImpl(url, {
          method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { accept: 'application/json', 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify(body),
        });
        if (!response?.ok) throw new Error('Assistant service unavailable.');
        const result = await response.json();
        return openAiCompatible ? unwrapInterviewResponse(result) : (result?.output || result);
      } finally {
        clearTimeout(timer);
      }
    },
    async suggestStream({ text, analysis, context = {}, onDelta, signal } = {}) {
      if (typeof modelProvider?.stream !== 'function') return assistant.suggest({ text, analysis, context });
      const result = await modelProvider.stream({
        system: 'You are an interview coach. Return a JSON object with text, framework, and followUps. Do not include markdown fences around the JSON.',
        messages: [{ role: 'user', content: buildInterviewPrompt(text, analysis, context) }],
        maxTokens: 1024,
        temperature: 0.2,
        signal,
        onDelta,
      });
      if (!result.ok) throw new Error(result.message || 'Assistant service unavailable.');
      return parseChatContent(result.text);
    },
  };
  return assistant;
}

module.exports = { createHttpInterviewAssistant };
