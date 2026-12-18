'use strict';

const nodeFs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const KNOWLEDGE_VERSION = 1;
const MAX_DOCUMENT_CHARS = 200000;
const MAX_CHUNK_CHARS = 1200;
const CHUNK_OVERLAP_CHARS = 120;
const DEFAULT_MAX_CONTEXT_CHARS = 6000;
const DEFAULT_SEARCH_LIMIT = 8;
const SUPPORTED_EXTENSIONS = new Set(['.md', '.markdown', '.txt', '.json', '.pdf']);

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function normalizeSourceName(value) {
  const raw = String(value || '').replace(/\\/g, '/').split('/').pop() || 'document.txt';
  const cleaned = raw.replace(/[\u0000-\u001f\u007f]/g, '').trim() || 'document.txt';
  return cleaned.slice(0, 180);
}

function extensionFor(sourceName) {
  return path.extname(sourceName).toLowerCase();
}

function titleFor(sourceName) {
  const title = path.basename(sourceName, path.extname(sourceName)).trim();
  return (title || 'Untitled document').slice(0, 120);
}

function normalizeDocumentText(sourceName, value) {
  const extension = extensionFor(sourceName);
  if (extension === '.json') {
    try { value = JSON.stringify(JSON.parse(String(value || '')), null, 2); } catch { throw new TypeError('JSON knowledge documents must contain valid JSON.'); }
  }
  const text = String(value || '')
    .replace(/\u0000/g, '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) throw new TypeError('Knowledge document cannot be empty.');
  if (text.length > MAX_DOCUMENT_CHARS) throw new RangeError('Knowledge document is too large.');
  return text;
}

function splitText(text, maxChars = MAX_CHUNK_CHARS, overlap = CHUNK_OVERLAP_CHARS) {
  if (!Number.isInteger(maxChars) || maxChars < 200 || maxChars > MAX_DOCUMENT_CHARS) throw new RangeError('Invalid knowledge chunk size.');
  if (!Number.isInteger(overlap) || overlap < 0 || overlap >= maxChars) throw new RangeError('Invalid knowledge chunk overlap.');
  if (!text) return [];
  const chunks = [];
  const step = maxChars - overlap;
  for (let start = 0; start < text.length; start += step) {
    chunks.push(text.slice(start, start + maxChars));
    if (start + maxChars >= text.length) break;
  }
  return chunks;
}

function termsFor(value) {
  const text = String(value || '').toLowerCase();
  const terms = new Set(text.match(/[a-z0-9][a-z0-9_-]*/g) || []);
  const cjk = [...text.matchAll(/[\u3400-\u9fff]/gu)].map((match) => match[0]);
  for (const character of cjk) terms.add(character);
  for (let index = 0; index < cjk.length - 1; index += 1) terms.add(`${cjk[index]}${cjk[index + 1]}`);
  return [...terms].filter((term) => term.length > 0);
}

function scoreChunk(query, document, chunk) {
  const normalizedQuery = String(query || '').trim().toLowerCase();
  const terms = termsFor(normalizedQuery);
  if (!normalizedQuery || !terms.length) return 0;
  const haystack = chunk.text.toLowerCase();
  const title = `${document.title} ${document.sourceName}`.toLowerCase();
  let score = haystack.includes(normalizedQuery) ? 12 : 0;
  for (const term of terms) {
    if (haystack.includes(term)) score += term.length > 1 ? 2 : 1;
    if (title.includes(term)) score += 1;
  }
  return score;
}

function publicDocument(document) {
  return {
    id: document.id,
    title: document.title,
    sourceName: document.sourceName,
    importedAt: document.importedAt,
    chars: document.chars,
    chunks: document.chunks.length,
  };
}

function sanitizeDocument(value) {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string' || typeof value.sourceName !== 'string' || !Array.isArray(value.chunks)) return null;
  const sourceName = normalizeSourceName(value.sourceName);
  if (!SUPPORTED_EXTENSIONS.has(extensionFor(sourceName))) return null;
  const chunks = value.chunks.filter((chunk) => chunk && typeof chunk.id === 'string' && typeof chunk.text === 'string' && chunk.text).map((chunk) => ({ id: chunk.id, text: chunk.text }));
  if (!chunks.length) return null;
  return {
    id: value.id,
    title: titleFor(sourceName),
    sourceName,
    importedAt: Number.isFinite(value.importedAt) ? value.importedAt : Date.now(),
    chars: Number.isFinite(value.chars) ? value.chars : chunks.reduce((total, chunk) => total + chunk.text.length, 0),
    chunks,
  };
}

function createKnowledgeStore(filePath, { fs = nodeFs, clock = () => Date.now(), idFactory = randomUUID } = {}) {
  const target = typeof filePath === 'string' && filePath.trim() ? path.resolve(filePath) : null;
  let documents = [];
  let enabled = true;
  let maxContextChars = DEFAULT_MAX_CONTEXT_CHARS;

  function persist() {
    if (!target) return;
    const document = JSON.stringify({ version: KNOWLEDGE_VERSION, enabled, maxContextChars, documents }, null, 2) + '\n';
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = `${target}.tmp`;
    fs.writeFileSync(temporary, document, { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(temporary, 0o600); } catch {}
    fs.renameSync(temporary, target);
  }

  function load() {
    if (!target) return;
    let raw;
    try { raw = fs.readFileSync(target, 'utf8'); } catch { return; }
    try {
      const parsed = JSON.parse(raw);
      if (parsed?.version !== KNOWLEDGE_VERSION || !Array.isArray(parsed.documents)) return;
      documents = parsed.documents.map(sanitizeDocument).filter(Boolean);
      enabled = parsed.enabled !== false;
      maxContextChars = Number.isInteger(parsed.maxContextChars) && parsed.maxContextChars >= 200 ? Math.min(parsed.maxContextChars, DEFAULT_MAX_CONTEXT_CHARS) : DEFAULT_MAX_CONTEXT_CHARS;
    } catch {}
  }
  load();

  function importDocument({ sourceName, text } = {}) {
    const safeName = normalizeSourceName(sourceName);
    if (!SUPPORTED_EXTENSIONS.has(extensionFor(safeName))) throw new TypeError('Only Markdown, text, JSON, and text-based PDF knowledge documents are supported.');
    const normalized = normalizeDocumentText(safeName, text);
    const document = {
      id: String(idFactory()),
      title: titleFor(safeName),
      sourceName: safeName,
      importedAt: Number(clock()),
      chars: normalized.length,
      chunks: splitText(normalized).map((chunk, index) => ({ id: `${String(idFactory())}-${index + 1}`, text: chunk })),
    };
    documents = [...documents.filter((item) => item.sourceName !== safeName), document];
    persist();
    return publicDocument(document);
  }

  function listDocuments() {
    return documents.map(publicDocument);
  }

  function search(query, { limit = DEFAULT_SEARCH_LIMIT } = {}) {
    const boundedLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 20) : DEFAULT_SEARCH_LIMIT;
    const matches = [];
    for (const document of documents) {
      for (const chunk of document.chunks) {
        const score = scoreChunk(query, document, chunk);
        if (score > 0) matches.push({ id: chunk.id, documentId: document.id, title: document.title, sourceName: document.sourceName, text: chunk.text, score });
      }
    }
    return matches.sort((left, right) => right.score - left.score || left.sourceName.localeCompare(right.sourceName) || left.id.localeCompare(right.id)).slice(0, boundedLimit);
  }

  function buildContext(query, { limit = DEFAULT_SEARCH_LIMIT, maxChars = maxContextChars } = {}) {
    if (!enabled) return { enabled: false, text: '', results: [] };
    const boundedMax = Number.isInteger(maxChars) && maxChars > 0 ? Math.min(maxChars, DEFAULT_MAX_CONTEXT_CHARS) : maxContextChars;
    const results = search(query, { limit });
    const sections = [];
    let remaining = boundedMax;
    for (const result of results) {
      if (remaining <= 0) break;
      const header = `[${result.title} · ${result.sourceName}]\n`;
      const section = `${header}${result.text}`;
      const value = section.length <= remaining ? section : section.slice(0, remaining).trimEnd();
      if (value) sections.push(value);
      remaining -= value.length + 2;
    }
    return { enabled: true, text: sections.join('\n\n').slice(0, boundedMax), results };
  }

  function deleteDocument(id) {
    const next = documents.filter((document) => document.id !== id);
    if (next.length === documents.length) return false;
    documents = next;
    persist();
    return true;
  }

  function getSettings() { return { enabled, maxContextChars }; }
  function setEnabled(value) {
    if (typeof value !== 'boolean') throw new TypeError('Knowledge enabled must be a boolean.');
    enabled = value;
    persist();
    return getSettings();
  }

  function clearData() {
    const deleted = documents.length;
    documents = [];
    enabled = true;
    maxContextChars = DEFAULT_MAX_CONTEXT_CHARS;
    if (target) {
      try { fs.unlinkSync(target); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
      try { fs.unlinkSync(`${target}.tmp`); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    }
    return { deleted };
  }

  return { importDocument, listDocuments, search, buildContext, deleteDocument, getSettings, setEnabled, clearData };
}

module.exports = {
  CHUNK_OVERLAP_CHARS,
  DEFAULT_MAX_CONTEXT_CHARS,
  KNOWLEDGE_VERSION,
  MAX_CHUNK_CHARS,
  MAX_DOCUMENT_CHARS,
  SUPPORTED_EXTENSIONS,
  createKnowledgeStore,
  normalizeDocumentText,
  normalizeSourceName,
  splitText,
};
