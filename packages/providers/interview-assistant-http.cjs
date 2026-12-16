'use strict';

const DEFAULT_TIMEOUT_MS = 15000;

function createHttpInterviewAssistant({ endpoint, apiKey, model, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_TIMEOUT_MS } = {}) {
  if (typeof endpoint !== 'string' || !endpoint.trim()) throw new TypeError('Assistant endpoint is required.');
  let url;
  try { url = new URL(endpoint); } catch { throw new TypeError('Assistant endpoint must be a valid URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) throw new TypeError('Assistant endpoint must be an HTTP URL without embedded credentials.');
  if (typeof fetchImpl !== 'function') throw new TypeError('An assistant fetch implementation is required.');
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new TypeError('Invalid assistant timeout.');

  return {
    async suggest({ text, analysis, context = {} } = {}) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(url, {
          method: 'POST', redirect: 'error', signal: controller.signal,
          headers: { accept: 'application/json', 'content-type': 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}) },
          body: JSON.stringify({
            type: 'interview-assistant', transcript: String(text || ''), category: analysis?.category || 'generic',
            framework: analysis?.framework || [], language: context.language || null, model: model || undefined,
          }),
        });
        if (!response?.ok) throw new Error('Assistant service unavailable.');
        const result = await response.json();
        return result?.output || result;
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

module.exports = { createHttpInterviewAssistant };
