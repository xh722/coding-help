'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { COMMANDS, SCHEMAS, validateCommand, createIpcRouter } = require('../packages/core/ipc.cjs');

test('allowlist contains every renderer command', () => {
  assert.deepEqual(COMMANDS, [
    'auth.login', 'auth.continue-local', 'auth.logout', 'auth.get-session',
    'settings.get-model', 'settings.test-model', 'settings.save-model', 'settings.clear-model',
    'session.start', 'session.pause', 'session.resume', 'session.stop', 'session.get-current', 'session.list', 'session.review', 'session.delete', 'session.export', 'session.import', 'capability.get-dashboard', 'resume.optimize',
    'knowledge.list', 'knowledge.import', 'knowledge.delete', 'knowledge.search', 'knowledge.get-settings', 'knowledge.set-enabled',
    'career.get-board', 'career.add-application', 'career.update-application', 'career.delete-application', 'career.add-offer', 'career.update-offer', 'career.delete-offer',
    'interview.suggest', 'suggestion.cancel',
    'capture.get-displays', 'capture.take-screenshot', 'capture.ocr-screen', 'capture.ocr-region', 'capture.pick-ocr-region', 'capture.region-selected', 'capture.region-cancel', 'capture.ocr-watch-start', 'capture.ocr-watch-stop', 'capture.ocr-watch-status',
    'coding.analyze-text', 'coding.cancel',
    'privacy.get-status', 'privacy.set-shared-stealth', 'privacy.set-minimize-to-tray', 'privacy.clear-local-data', 'window.toggle-boss-key', 'window.show-dashboard',
    'audio.select-file', 'audio.use-demo', 'audio.get-status', 'audio.use-microphone', 'audio.use-system',
    'audio.microphone-ready', 'audio.microphone-chunk', 'audio.microphone-failed', 'audio.system-ready', 'audio.system-chunk', 'audio.system-failed', 'audio.get-system-capabilities',
    'overlay.set-visible', 'overlay.set-bounds', 'overlay.set-click-through', 'capabilities.get', 'app.get-version', 'update.check', 'update.open-download',
  ]);
  assert.equal(Object.isFrozen(SCHEMAS), true);
  assert.equal(Object.isFrozen(SCHEMAS['session.start']), true);
});

test('unknown commands are rejected', async () => {
  const router = createIpcRouter({});
  await assert.rejects(async () => router.dispatch('shell.exec', {}, { source: 'renderer', windowId: 1 }), (error) => {
    assert.match(error.message, /unknown command/i);
    assert.equal(error.code, 'UNKNOWN_COMMAND');
    assert.deepEqual(error.error, { code: 'UNKNOWN_COMMAND', message: 'Unknown command' });
    return true;
  });
});

test('local continuation command accepts an empty payload', () => {
  assert.equal(validateCommand('auth.continue-local', {}).ok, true);
  assert.equal(validateCommand('auth.continue-local', { email: 'unexpected' }).ok, false);
});

test('screen capture commands accept an optional display id', () => {
  assert.equal(validateCommand('capture.ocr-screen', {}).ok, true);
  assert.equal(validateCommand('capture.ocr-screen', { displayId: 'display-2' }).ok, true);
  assert.equal(validateCommand('capture.ocr-region', { x: 0, y: 0, width: 100, height: 100, displayId: 'display-2' }).ok, true);
  assert.equal(validateCommand('capture.pick-ocr-region', { displayId: 'display-2' }).ok, true);
  assert.equal(validateCommand('capture.ocr-screen', { displayId: 2 }).ok, false);
  assert.equal(validateCommand('capture.ocr-watch-start', { displayId: 'display-2', intervalMs: 3000 }).ok, true);
  assert.equal(validateCommand('capture.ocr-watch-start', { intervalMs: '3000' }).ok, false);
  assert.equal(validateCommand('capture.ocr-watch-stop', {}).ok, true);
  assert.equal(validateCommand('capture.ocr-watch-status', {}).ok, true);
});

test('session.start rejects missing metadata title and unknown fields', () => {
  assert.equal(validateCommand('session.start', {}).ok, false);
  assert.equal(validateCommand('session.start', { title: 'demo' }).ok, true);
  assert.equal(validateCommand('session.start', { title: 'demo', extra: true }).ok, false);
});

test('capabilities.get accepts only the optional deep flag', () => {
  assert.equal(validateCommand('capabilities.get', {}).ok, true);
  assert.equal(validateCommand('capabilities.get', { deep: true }).ok, true);
  assert.equal(validateCommand('capabilities.get', { deep: 'yes' }).ok, false);
  assert.equal(validateCommand('capabilities.get', { extra: true }).ok, false);
});

test('knowledge commands validate safe bounded payloads', () => {
  assert.equal(validateCommand('knowledge.list', {}).ok, true);
  assert.equal(validateCommand('knowledge.import', {}).ok, true);
  assert.equal(validateCommand('knowledge.delete', { id: 'doc-1' }).ok, true);
  assert.equal(validateCommand('knowledge.delete', {}).ok, false);
  assert.equal(validateCommand('knowledge.search', { query: 'architecture' }).ok, true);
  assert.equal(validateCommand('knowledge.search', { query: '' }).ok, false);
  assert.equal(validateCommand('knowledge.set-enabled', { enabled: true }).ok, true);
  assert.equal(validateCommand('knowledge.set-enabled', { enabled: 'yes' }).ok, false);
});

test('career commands validate safe bounded payloads', () => {
  assert.equal(validateCommand('career.get-board', {}).ok, true);
  assert.equal(validateCommand('career.add-application', { company: 'Acme', role: 'Engineer' }).ok, true);
  assert.equal(validateCommand('career.add-application', { company: '', role: 'Engineer' }).ok, true);
  assert.equal(validateCommand('career.update-application', { id: 'app-1', stage: 'offer' }).ok, true);
  assert.equal(validateCommand('career.delete-application', {}).ok, false);
  assert.equal(validateCommand('career.add-offer', { company: 'Acme', role: 'Engineer' }).ok, true);
  assert.equal(validateCommand('career.delete-offer', {}).ok, false);
});

test('region OCR validates a bounded display rectangle', () => {
  assert.equal(validateCommand('capture.ocr-region', { x: 0, y: 0, width: 640, height: 360 }).ok, true);
  assert.equal(validateCommand('capture.ocr-region', { x: -1, y: 0, width: 640, height: 360 }).ok, false);
  assert.equal(validateCommand('capture.ocr-region', { x: 0, y: 0, width: 0, height: 360 }).ok, false);
  assert.equal(validateCommand('capture.ocr-region', { x: 0, y: 0, width: 20000, height: 360 }).ok, false);
});

test('region picker commands validate only bounded selections', () => {
  assert.equal(validateCommand('capture.pick-ocr-region', {}).ok, true);
  assert.equal(validateCommand('capture.region-cancel', {}).ok, true);
  assert.equal(validateCommand('capture.region-selected', { x: 12, y: 24, width: 320, height: 180 }).ok, true);
  assert.equal(validateCommand('capture.region-selected', { x: -1, y: 24, width: 320, height: 180 }).ok, false);
});

test('edited Coding text validates a bounded prompt', () => {
  assert.equal(validateCommand('coding.analyze-text', { text: 'Solve this array problem.' }).ok, true);
  assert.equal(validateCommand('coding.analyze-text', { text: '   ' }).ok, false);
  assert.equal(validateCommand('coding.analyze-text', { text: 'x'.repeat(32769) }).ok, false);
});

test('capability and resume commands validate bounded payloads', () => {
  assert.equal(validateCommand('capability.get-dashboard', {}).ok, true);
  assert.equal(validateCommand('resume.optimize', { text: 'resume' }).ok, true);
  assert.equal(validateCommand('resume.optimize', { text: '   ' }).ok, false);
  assert.equal(validateCommand('resume.optimize', { text: 'x'.repeat(30001) }).ok, false);
});

test('desktop privacy commands validate strict payloads', () => {
  assert.equal(validateCommand('privacy.get-status', {}).ok, true);
  assert.equal(validateCommand('privacy.set-shared-stealth', { enabled: true }).ok, true);
  assert.equal(validateCommand('privacy.set-shared-stealth', { enabled: 'yes' }).ok, false);
  assert.equal(validateCommand('overlay.set-click-through', { enabled: true }).ok, true);
  assert.equal(validateCommand('overlay.set-click-through', { enabled: 'yes' }).ok, false);
  assert.equal(validateCommand('privacy.set-minimize-to-tray', { enabled: true }).ok, true);
  assert.equal(validateCommand('privacy.clear-local-data', { scope: 'all' }).ok, true);
  assert.equal(validateCommand('privacy.clear-local-data', { scope: 'sessions' }).ok, false);
  assert.equal(validateCommand('privacy.clear-local-data', {}).ok, false);
  assert.equal(validateCommand('window.toggle-boss-key', {}).ok, true);
  assert.equal(validateCommand('window.show-dashboard', {}).ok, true);
});

test('manual interview commands validate question text and language', () => {
  assert.equal(validateCommand('interview.suggest', { text: 'How do you debug a production incident?' }).ok, true);
  assert.equal(validateCommand('interview.suggest', { text: '  ' }).ok, false);
  assert.equal(validateCommand('interview.suggest', { text: 'Question', language: 'en' }).ok, true);
  assert.equal(validateCommand('suggestion.cancel', {}).ok, true);
});

test('dispatch validates and passes a safe context to the handler', async () => {
  let received;
  const router = createIpcRouter({ 'session.start': async (payload, context) => {
    received = { payload, context };
    return { id: 's1' };
  }});
  const result = await router.dispatch('session.start', { title: 'demo' }, { source: 'renderer', windowId: 7 });
  assert.deepEqual(result, { id: 's1' });
  assert.deepEqual(received, { payload: { title: 'demo' }, context: { source: 'renderer', windowId: 7 } });
});

test('dispatch rejects missing or invalid renderer context', async () => {
  const router = createIpcRouter({ 'app.get-version': () => 'ok' });
  for (const context of [null, {}, { source: 'main', windowId: 1 }, { source: 'renderer', windowId: '' }, { source: 'renderer', windowId: NaN }, { source: 'renderer', windowId: Infinity }]) {
    const result = await router.dispatch('app.get-version', {}, context);
    assert.deepEqual(result, { ok: false, error: { code: 'INVALID_CONTEXT', message: 'Invalid renderer context' } });
  }
});

test('sanitizes handler returned errors', async () => {
  const router = createIpcRouter({ 'app.get-version': () => ({ ok: false, error: {
    code: 'AUTH_FAILED', message: 'password=secret token=abc', stack: 'private stack', token: 'abc', password: 'secret'
  }}) });
  const result = await router.dispatch('app.get-version', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(result, { ok: false, error: { code: 'AUTH_FAILED', message: 'Request failed' } });
});

test('handler failures become structured errors without stacks', async () => {
  const router = createIpcRouter({ 'app.get-version': () => { throw new Error('token=secret'); } });
  const result = await router.dispatch('app.get-version', {}, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'HANDLER_ERROR');
  assert.match(result.error.message, /request failed/i);
  assert.equal('stack' in result.error, false);
  assert.equal(result.error.message.includes('secret'), false);
});
