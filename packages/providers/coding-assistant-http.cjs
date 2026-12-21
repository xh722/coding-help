'use strict';

const { createModelProvider } = require('./model-provider.cjs');

const DEFAULT_TIMEOUT_MS = 20000;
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

function unwrapCodingResponse(value) {
  const output = value?.output ?? value?.result ?? value?.answer ?? value;
  if (output?.choices?.[0]?.message?.content !== undefined) return parseChatContent(output.choices[0].message.content);
  if (output?.message?.content !== undefined) return parseChatContent(output.message.content);
  if (output?.output_text !== undefined) return parseChatContent(output.output_text);
  return output;
}

function normalizeKnowledgeContext(value) {
  return String(value || '').replace(/\u0000/g, '').trim().slice(0, MAX_KNOWLEDGE_CONTEXT_CHARS);
}

function providerError(result, fallback) {
  const error = new Error(result?.message || fallback);
  if (typeof result?.code === 'string') error.code = result.code;
  return error;
}

function buildCodingPrompt(problemText, knowledgeContext) {
  const context = normalizeKnowledgeContext(knowledgeContext);
  return context ? `${problemText}\n\nSelected local reference context (use only when relevant):\n${context}` : problemText;
}

function createHttpCodingAssistant({ endpoint, apiKey, model, protocol = 'auto', fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof endpoint !== 'string' || !endpoint.trim()) throw new TypeError('Coding assistant endpoint is required.');
  let url;
  try { url = new URL(endpoint); } catch { throw new TypeError('Coding assistant endpoint must be a valid URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError('Coding assistant endpoint must be an HTTP URL without embedded credentials.');
  if (typeof fetchImpl !== 'function') throw new TypeError('A coding assistant fetch implementation is required.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new TypeError('Invalid coding assistant timeout.');
  const openAiCompatible = isChatCompletionsEndpoint(url);
  let modelProvider = null;
  try {
    const provider = createModelProvider({ endpoint, apiKey, model, protocol, fetchImpl, timeoutMs });
    if (provider.protocol || protocol !== 'auto') modelProvider = provider;
  } catch (error) {
    if (protocol !== 'auto') throw error;
  }

  const assistant = {
    async analyze({ text, language, detection, knowledgeContext, signal } = {}) {
      const problemText = String(text || '').trim();
      if (!problemText) throw new TypeError('Coding problem text is required.');
      const prompt = buildCodingPrompt(problemText, knowledgeContext);
      if (modelProvider) {
        const result = await modelProvider.complete({
          system: 'You are a coding interview assistant. Return a JSON object with title, summary, approach, code, language, complexity, edgeCases, and followUps. Do not include markdown fences around the JSON.',
          messages: [{ role: 'user', content: prompt }],
          maxTokens: 2048,
          temperature: 0.2,
          signal,
        });
        if (!result.ok) throw providerError(result, 'Coding assistant service unavailable.');
        return parseChatContent(result.text);
      }
      const controller = new AbortController();
      const abortFromCaller = () => controller.abort(signal?.reason);
      if (signal?.aborted) abortFromCaller();
      else signal?.addEventListener?.('abort', abortFromCaller, { once: true });
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const body = openAiCompatible ? {
          model: model || undefined,
          messages: [
            { role: 'system', content: 'You are a coding interview assistant. Return a JSON object with title, summary, approach, code, language, complexity, edgeCases, and followUps. Do not include markdown fences around the JSON.' },
            { role: 'user', content: problemText },
          ],
        } : {
          type: 'coding-assistant', source: 'screen-ocr', problemText,
          language: language || null, signals: detection?.signals || [], model: model || undefined,
          ...(normalizeKnowledgeContext(knowledgeContext) ? { knowledgeContext: normalizeKnowledgeContext(knowledgeContext) } : {}),
        };
        const response = await fetchImpl(url, {
          method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { accept: 'application/json', 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify(body),
        });
        if (!response?.ok) throw new Error('Coding assistant service unavailable.');
        return unwrapCodingResponse(await response.json());
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', abortFromCaller);
      }
    },
    async analyzeStream({ text, language, detection, knowledgeContext, onDelta, signal } = {}) {
      const problemText = String(text || '').trim();
      if (!problemText) throw new TypeError('Coding problem text is required.');
      if (typeof modelProvider?.stream !== 'function') return assistant.analyze({ text: problemText, language, detection, knowledgeContext, signal });
      const result = await modelProvider.stream({
        system: 'You are a coding interview assistant. Return a JSON object with title, summary, approach, code, language, complexity, edgeCases, and followUps. Do not include markdown fences around the JSON.',
        messages: [{ role: 'user', content: buildCodingPrompt(problemText, knowledgeContext) }],
        maxTokens: 2048,
        temperature: 0.2,
        signal,
        onDelta,
      });
      if (!result.ok) throw providerError(result, 'Coding assistant service unavailable.');
      return parseChatContent(result.text);
    },
  };
  return assistant;
}

module.exports = { createHttpCodingAssistant, parseChatContent, unwrapCodingResponse };
