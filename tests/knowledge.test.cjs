'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { createKnowledgeStore } = require('../packages/core/knowledge.cjs');

function tempPath() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-knowledge-'));
  return { directory, file: path.join(directory, 'knowledge.json') };
}

test('knowledge store imports supported text, strips source paths, persists metadata, and searches chunks', () => {
  const target = tempPath();
  try {
    const store = createKnowledgeStore(target.file, { clock: () => 1700000000000 });
    const imported = store.importDocument({
      sourceName: '/private/resume/project-notes.md',
      text: '# Payments project\n\nWe moved the checkout service to an idempotent event workflow.\n\nThe migration reduced duplicate charges.',
    });

    assert.equal(imported.sourceName, 'project-notes.md');
    assert.equal('sourcePath' in imported, false);
    assert.equal(imported.chunks > 0, true);
    assert.deepEqual(store.listDocuments(), [{
      id: imported.id,
      title: 'project-notes',
      sourceName: 'project-notes.md',
      importedAt: 1700000000000,
      chars: 124,
      chunks: imported.chunks,
    }]);
    const matches = store.search('idempotent event workflow');
    assert.equal(matches.length > 0, true);
    assert.match(matches[0].text, /idempotent event workflow/);
    assert.equal(matches[0].sourceName, 'project-notes.md');
    assert.equal('sourcePath' in matches[0], false);

    const restored = createKnowledgeStore(target.file, { clock: () => 1700000001000 });
    assert.deepEqual(restored.listDocuments(), store.listDocuments());
    assert.equal(restored.search('duplicate charges')[0].title, 'project-notes');
  } finally {
    fs.rmSync(target.directory, { recursive: true, force: true });
  }
});

test('knowledge context is bounded, opt-in, and deletes documents atomically', () => {
  const store = createKnowledgeStore(null, { clock: () => 1700000000000 });
  const first = store.importDocument({ sourceName: 'resume.txt', text: 'Senior engineer. '.repeat(300) });
  const second = store.importDocument({ sourceName: 'other.txt', text: 'Unrelated material.' });
  const context = store.buildContext('Senior engineer', { maxChars: 240 });

  assert.equal(context.enabled, true);
  assert.equal(context.text.length <= 240, true);
  assert.equal(context.results.length > 0, true);
  assert.match(context.text, /resume/);
  store.setEnabled(false);
  assert.deepEqual(store.buildContext('Senior engineer'), { enabled: false, text: '', results: [] });
  store.setEnabled(true);
  assert.equal(store.deleteDocument(first.id), true);
  assert.equal(store.deleteDocument(first.id), false);
  assert.deepEqual(store.listDocuments().map((item) => item.id), [second.id]);
});

test('knowledge clearData removes documents, settings, and persisted files', () => {
  const target = tempPath();
  try {
    const store = createKnowledgeStore(target.file, { clock: () => 1700000000000 });
    store.importDocument({ sourceName: 'notes.md', text: 'Keep this local.' });
    store.setEnabled(false);
    const result = store.clearData();
    assert.deepEqual(result, { deleted: 1 });
    assert.deepEqual(store.listDocuments(), []);
    assert.deepEqual(store.getSettings(), { enabled: true, maxContextChars: 6000 });
    assert.equal(fs.existsSync(target.file), false);
  } finally {
    fs.rmSync(target.directory, { recursive: true, force: true });
  }
});

test('knowledge store rejects unsupported, empty, and oversized documents', () => {
  const store = createKnowledgeStore(null);
  assert.throws(() => store.importDocument({ sourceName: 'notes.docx', text: 'not supported' }), /supported/i);
  assert.throws(() => store.importDocument({ sourceName: 'notes.md', text: '   ' }), /empty/i);
  assert.throws(() => store.importDocument({ sourceName: 'notes.md', text: 'x'.repeat(200001) }), /large|long/i);
});

test('knowledge store accepts text extracted from a PDF and preserves the PDF source name', () => {
  const store = createKnowledgeStore(null, { clock: () => 1700000000000 });
  const imported = store.importDocument({ sourceName: 'interview-prep.pdf', text: 'Use idempotency keys for retry-safe writes.' });

  assert.equal(imported.sourceName, 'interview-prep.pdf');
  assert.equal(store.search('idempotency keys')[0].sourceName, 'interview-prep.pdf');
});
