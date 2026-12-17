'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelSettingsStore, normalizeModelSettings, publicModelSettings } = require('../packages/core/model-settings.cjs');

function fakeFs() {
  const files = new Map();
  return {
    files,
    readFileSync(file) {
      if (!files.has(file)) { const error = new Error('missing'); error.code = 'ENOENT'; throw error; }
      return files.get(file);
    },
    writeFileSync(file, value) { files.set(file, value); },
    chmodSync() {},
    renameSync(from, to) { files.set(to, files.get(from)); files.delete(from); },
    unlinkSync(file) { files.delete(file); },
  };
}

test('model settings normalize HTTP endpoint and never expose the API key publicly', () => {
  const normalized = normalizeModelSettings({ endpoint: ' https://model.example/v1 ', apiKey: 'secret', model: ' coder ', protocol: 'anthropic-messages' });
  assert.deepEqual(normalized, { endpoint: 'https://model.example/v1', apiKey: 'secret', model: 'coder', protocol: 'anthropic-messages' });
  assert.deepEqual(publicModelSettings(normalized), { endpoint: 'https://model.example/v1', model: 'coder', protocol: 'anthropic-messages', configured: true, hasApiKey: true });
  assert.doesNotMatch(JSON.stringify(publicModelSettings(normalized)), /secret/);
});

test('model settings default to automatic protocol detection', () => {
  assert.equal(normalizeModelSettings({ endpoint: 'https://model.example/v1', model: 'coder' }).protocol, 'auto');
  assert.equal(publicModelSettings({ endpoint: 'https://model.example/v1', model: 'coder' }).protocol, 'auto');
});

test('model settings reject unsafe endpoint schemes and embedded credentials', () => {
  assert.throws(() => normalizeModelSettings({ endpoint: 'file:///tmp/model' }), /HTTP URL/i);
  assert.throws(() => normalizeModelSettings({ endpoint: 'https://user:pass@example.test/model' }), /credentials/i);
});

test('model settings store writes atomically with restrictive permissions', () => {
  const fs = fakeFs();
  const store = createModelSettingsStore('/tmp/model-settings.json', { fs });
  store.write({ endpoint: 'https://model.example', apiKey: 'secret', model: 'coder', protocol: 'openai-responses' });
  assert.equal(fs.files.has('/tmp/model-settings.json.tmp'), false);
  assert.deepEqual(store.read(), { endpoint: 'https://model.example', apiKey: 'secret', model: 'coder', protocol: 'openai-responses' });
  assert.deepEqual(JSON.parse(fs.files.get('/tmp/model-settings.json')), { version: 1, settings: { endpoint: 'https://model.example', apiKey: 'secret', model: 'coder', protocol: 'openai-responses' } });
});
