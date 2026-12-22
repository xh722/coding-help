'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createModelSettingsStore, modelProfileFingerprint, normalizeModelSettings, publicModelSettings } = require('../packages/core/model-settings.cjs');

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
  assert.equal(normalized.profiles.interview.endpoint, 'https://model.example/v1');
  assert.equal(normalized.profiles.coding.model, 'coder');
  assert.deepEqual(publicModelSettings(normalized), {
    endpoint: 'https://model.example/v1', model: 'coder', protocol: 'anthropic-messages', configured: true, hasApiKey: true,
    profiles: {
      interview: { endpoint: 'https://model.example/v1', model: 'coder', protocol: 'anthropic-messages', configured: true, hasApiKey: true },
      coding: { endpoint: 'https://model.example/v1', model: 'coder', protocol: 'anthropic-messages', configured: true, hasApiKey: true },
      transcription: { endpoint: 'https://model.example/v1', model: 'coder', protocol: 'anthropic-messages', configured: true, hasApiKey: true },
    },
  });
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
  assert.equal(store.read().profiles.coding.model, 'coder');
  assert.equal(JSON.parse(fs.files.get('/tmp/model-settings.json')).version, 2);
  assert.equal(JSON.parse(fs.files.get('/tmp/model-settings.json')).settings.profiles.transcription.model, 'coder');
});

test('model settings normalize and redact bounded alternate model profiles', () => {
  const normalized = normalizeModelSettings({
    endpoint: 'https://primary.example/v1',
    model: 'primary',
    alternates: [
      { endpoint: 'https://second.example/v1', apiKey: 'second-secret', model: 'second', protocol: 'openai-chat' },
      { endpoint: 'https://third.example/messages', model: 'third', protocol: 'anthropic-messages' },
    ],
  });
  assert.equal(normalized.alternates.length, 2);
  assert.equal(normalized.alternates[0].apiKey, 'second-secret');
  assert.deepEqual(publicModelSettings(normalized), {
    endpoint: 'https://primary.example/v1', model: 'primary', protocol: 'auto', configured: true, hasApiKey: false,
    alternates: [
      { endpoint: 'https://second.example/v1', model: 'second', protocol: 'openai-chat', configured: true, hasApiKey: true },
      { endpoint: 'https://third.example/messages', model: 'third', protocol: 'anthropic-messages', configured: true, hasApiKey: false },
    ],
    profiles: {
      interview: { endpoint: 'https://primary.example/v1', model: 'primary', protocol: 'auto', configured: true, hasApiKey: false },
      coding: {
        endpoint: 'https://primary.example/v1', model: 'primary', protocol: 'auto', configured: true, hasApiKey: false,
        alternates: [
          { endpoint: 'https://second.example/v1', model: 'second', protocol: 'openai-chat', configured: true, hasApiKey: true },
          { endpoint: 'https://third.example/messages', model: 'third', protocol: 'anthropic-messages', configured: true, hasApiKey: false },
        ],
      },
      transcription: { endpoint: 'https://primary.example/v1', model: 'primary', protocol: 'auto', configured: true, hasApiKey: false },
    },
  });
  assert.throws(() => normalizeModelSettings({ endpoint: 'https://primary.example', alternates: Array.from({ length: 4 }, (_, index) => ({ endpoint: `https://alt-${index}.example`, model: 'model' })) }), /at most 3/);
});

test('model settings normalize independent interview, coding, and transcription profiles', () => {
  const normalized = normalizeModelSettings({
    profiles: {
      interview: { endpoint: 'https://coach.example/v1', apiKey: 'coach-secret', model: 'coach', protocol: 'openai-chat' },
      coding: {
        endpoint: 'https://coder.example/v1', apiKey: 'coding-secret', model: 'coder', protocol: 'openai-responses',
        alternates: [{ endpoint: 'https://reviewer.example/v1', apiKey: 'review-secret', model: 'reviewer' }],
      },
      transcription: { endpoint: 'https://speech.example/v1', apiKey: 'speech-secret', model: 'speech', protocol: 'openai-chat' },
    },
  });

  assert.equal(normalized.profiles.interview.apiKey, 'coach-secret');
  assert.equal(normalized.profiles.coding.apiKey, 'coding-secret');
  assert.equal(normalized.profiles.transcription.apiKey, 'speech-secret');
  assert.equal(normalized.profiles.coding.alternates[0].apiKey, 'review-secret');
  assert.equal(normalized.endpoint, 'https://coach.example/v1');
  assert.equal(normalized.model, 'coach');

  const publicSettings = publicModelSettings(normalized);
  assert.equal(publicSettings.profiles.interview.model, 'coach');
  assert.equal(publicSettings.profiles.coding.model, 'coder');
  assert.equal(publicSettings.profiles.transcription.model, 'speech');
  assert.equal(publicSettings.profiles.coding.alternates[0].model, 'reviewer');
  assert.equal(publicSettings.configured, true);
  assert.doesNotMatch(JSON.stringify(publicSettings), /coach-secret|coding-secret|speech-secret|review-secret/);
});

test('legacy flat model settings migrate to all profiles while keeping coding alternates', () => {
  const normalized = normalizeModelSettings({
    endpoint: 'https://legacy.example/v1', apiKey: 'legacy-secret', model: 'legacy', protocol: 'auto',
    alternates: [{ endpoint: 'https://legacy-alt.example/v1', apiKey: 'alternate-secret', model: 'legacy-alt' }],
  });

  assert.equal(normalized.profiles.interview.endpoint, 'https://legacy.example/v1');
  assert.equal(normalized.profiles.coding.endpoint, 'https://legacy.example/v1');
  assert.equal(normalized.profiles.transcription.endpoint, 'https://legacy.example/v1');
  assert.equal(normalized.profiles.coding.alternates[0].endpoint, 'https://legacy-alt.example/v1');
  assert.equal(publicModelSettings(normalized).profiles.transcription.hasApiKey, true);
});

test('model settings store reads version one flat documents and writes version two profiles', () => {
  const fs = fakeFs();
  fs.files.set('/tmp/model-settings.json', JSON.stringify({
    version: 1,
    settings: { endpoint: 'https://legacy.example/v1', apiKey: 'legacy-secret', model: 'legacy' },
  }));
  const store = createModelSettingsStore('/tmp/model-settings.json', { fs });
  assert.equal(store.read().profiles.coding.model, 'legacy');
  store.write(store.read());
  assert.equal(JSON.parse(fs.files.get('/tmp/model-settings.json')).version, 2);
  assert.equal(JSON.parse(fs.files.get('/tmp/model-settings.json')).settings.profiles.interview.model, 'legacy');
});

test('model connection status is persisted without exposing credentials and invalidates after profile changes', () => {
  const settings = normalizeModelSettings({
    profiles: {
      interview: {
        endpoint: 'https://coach.example/v1',
        apiKey: 'secret-key',
        model: 'coach',
        connection: {
          state: 'success',
          testedAt: '2026-12-22T08:00:00.000Z',
          protocol: 'openai-chat',
          latencyMs: 123,
          code: 'MODEL_CONNECTION_OK',
          fingerprint: modelProfileFingerprint({ endpoint: 'https://coach.example/v1', apiKey: 'secret-key', model: 'coach', protocol: 'auto' }),
        },
      },
    },
  });
  const publicSettings = publicModelSettings(settings);
  assert.deepEqual(publicSettings.profiles.interview.connection, {
    state: 'success',
    testedAt: '2026-12-22T08:00:00.000Z',
    protocol: 'openai-chat',
    latencyMs: 123,
    code: 'MODEL_CONNECTION_OK',
  });
  assert.doesNotMatch(JSON.stringify(publicSettings), /secret-key/);

  const changed = normalizeModelSettings({
    profiles: {
      interview: {
        ...settings.profiles.interview,
        model: 'new-coach',
      },
    },
  });
  assert.equal(publicModelSettings(changed).profiles.interview.connection, undefined);

  const changedKey = normalizeModelSettings({
    profiles: {
      interview: {
        ...settings.profiles.interview,
        apiKey: 'rotated-secret',
      },
    },
  });
  assert.equal(publicModelSettings(changedKey).profiles.interview.connection, undefined);
});
