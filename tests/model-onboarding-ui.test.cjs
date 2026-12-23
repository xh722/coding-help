'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const rendererRoot = path.join(__dirname, '..', 'apps', 'desktop', 'renderer');
const html = fs.readFileSync(path.join(rendererRoot, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(rendererRoot, 'app.js'), 'utf8');
const styles = fs.readFileSync(path.join(rendererRoot, 'styles.css'), 'utf8');

test('model onboarding exposes an accessible connection test flow', () => {
  assert.match(html, /id="model-settings-test"[^>]*type="button"/);
  assert.match(html, /id="model-connection-status"[^>]*role="status"[^>]*aria-live="polite"/);
  assert.match(html, /id="model-protocol"[^>]*>/);
  assert.match(html, /Auto detect/);
  assert.match(html, /OpenAI Chat Completions/);
  assert.match(html, /OpenAI Responses/);
  assert.match(html, /Anthropic Messages/);
  assert.match(app, /settings\.test-model/);
  assert.match(app, /model-settings-test/);
  assert.match(app, /model-connection-status/);
  assert.match(app, /model-protocol/);
  assert.match(app, /protocol: \$\('\s*model-protocol/);
  assert.match(styles, /model-connection-status/);
});

test('model onboarding exposes independent interview, coding, and transcription profiles', () => {
  for (const id of ['model-endpoint', 'model-api-key', 'model-name', 'model-protocol', 'model-settings-test', 'model-interview-connection-status', 'model-coding-endpoint', 'model-coding-api-key', 'model-coding-name', 'model-coding-protocol', 'model-coding-settings-test', 'model-coding-connection-status', 'model-transcription-endpoint', 'model-transcription-api-key', 'model-transcription-name', 'model-transcription-protocol', 'model-transcription-settings-test', 'model-transcription-connection-status']) {
    assert.match(html, new RegExp(`id="${id}"`), id);
  }
  assert.match(html, /separate providers for interview coaching, Coding answers, and remote transcription/i);
  assert.match(app, /profiles: \{ interview: readModelProfile\('interview'\), coding: readModelProfile\('coding'\), transcription: readModelProfile\('transcription'\) \}/);
  assert.match(app, /testModelProfile\('coding'/);
  assert.match(app, /testModelProfile\('transcription'/);
});

test('first-run setup explains local continuation and readiness checklist', () => {
  assert.match(html, /local-dev@example\.com/);
  assert.match(html, /Continue in local mode/);
  assert.doesNotMatch(html, /local-dev-password/);
  assert.match(html, /id="setup-guide"/);
  assert.match(html, /id="setup-guide-list"/);
  assert.match(app, /renderSetupGuide/);
  assert.match(app, /auth\.continue-local/);
  assert.match(app, /setup-guide-list/);
  assert.match(styles, /setup-guide/);
});

test('setup guide distinguishes the core model profiles before declaring readiness', () => {
  assert.match(app, /const profiles = state\.modelSettings\?\.profiles \|\| \{\}/);
  assert.match(app, /configuredProfiles/);
  assert.match(app, /Interview \+ Coding/);
  assert.match(app, /Transcription is optional/);
});

test('model onboarding reports incomplete, unsaved, and tested profile states', () => {
  assert.match(app, /function modelProfileReadiness\(profile\)/);
  assert.match(app, /Add an API endpoint/);
  assert.match(app, /Add a model name/);
  assert.match(app, /modelConnection/);
  assert.match(app, /Unsaved changes — save this profile before testing again/);
  assert.match(app, /state\.modelConnection\[name\] = \{ state: 'success'/);
  assert.match(styles, /model-connection-status\.incomplete/);
  assert.match(styles, /model-connection-status\.dirty/);
});

test('model onboarding blocks connection tests for unsaved profile edits', () => {
  assert.match(app, /state\.modelConnection\[name\]\?\.state === 'dirty'/);
  assert.match(app, /save this profile before testing again/);
});

test('model onboarding exposes one-click save and core profile verification', () => {
  assert.match(html, /id="model-verify-core"[^>]*type="button"/);
  assert.match(html, /Save and test Interview \+ Coding/);
  assert.match(app, /async function saveModelProfiles/);
  assert.match(app, /settings\.save-model/);
  assert.match(app, /testModelProfile\('interview'/);
  assert.match(app, /testModelProfile\('coding'/);
  assert.match(app, /Transcription remains optional/);
});
