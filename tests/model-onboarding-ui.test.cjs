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

test('first-run setup explains the demo account and readiness checklist', () => {
  assert.match(html, /local-dev@example\.com/);
  assert.match(html, /local-dev-password/);
  assert.match(html, /id="setup-guide"/);
  assert.match(html, /id="setup-guide-list"/);
  assert.match(app, /renderSetupGuide/);
  assert.match(app, /setup-guide-list/);
  assert.match(styles, /setup-guide/);
});
