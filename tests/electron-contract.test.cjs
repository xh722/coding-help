'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const preload = require('../apps/desktop/preload/index.cjs');
const { createKnowledgeStore } = require('../packages/core/knowledge.cjs');

function fakeBridge() {
  const exposed = {};
  const listeners = new Map();
  const ipcRenderer = {
    invoke: async (...args) => args,
    on: (channel, listener) => listeners.set(channel, listener),
    removeListener: (channel, listener) => {
      if (listeners.get(channel) === listener) listeners.delete(channel);
    },
  };
  const contextBridge = { exposeInMainWorld: (name, api) => { exposed[name] = api; } };
  return { exposed, listeners, ipcRenderer, contextBridge };
}

test('preload exposes only the narrow localRebuild bridge', async () => {
  const fake = fakeBridge();
  const api = preload.installBridge(fake);
  assert.strictEqual(fake.exposed.localRebuild, api);
  assert.deepEqual(Object.keys(api).sort(), ['invoke', 'onEvent', 'removeEventListener']);
  assert.equal('send' in api, false);
  assert.equal('require' in api, false);
  assert.equal('process' in api, false);

  await assert.rejects(() => api.invoke('shell.open', {}), /Unknown command/);
  assert.deepEqual(await api.invoke('app.get-version', {}), ['local-rebuild:invoke', 'app.get-version', {}]);
});

test('privacy status exposes a bounded local data cleanup command', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-privacy-main-'));
  const sessionStorePath = path.join(root, 'sessions.json');
  const settingsPath = path.join(root, 'model.json');
  const knowledgePath = path.join(root, 'knowledge.json');
  const careerPath = path.join(root, 'career.json');
  const authPath = path.join(root, 'auth.json');
  const shellSettingsPath = path.join(root, 'shell.json');
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({ platform: 'linux', sessionStorePath, settingsPath, knowledgePath, careerPath, storePath: authPath, shellSettingsPath });
  t.after(async () => { await deps.shutdown(); fs.rmSync(root, { recursive: true, force: true }); });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send() {} } };
  const context = { source: 'renderer', windowId: 1 };
  deps.knowledge.importDocument({ sourceName: 'resume.md', text: 'Private project notes.' });
  deps.career.addApplication({ company: 'Acme', role: 'Engineer' });
  deps.setSharedStealth(false);
  const savedModel = await deps.router.dispatch('settings.save-model', { endpoint: 'https://model.example/v1', apiKey: 'secret-key', model: 'coder' }, context);
  assert.equal(savedModel.configured, true);
  const status = await deps.router.dispatch('privacy.get-status', {}, context);
  assert.equal(status.ok, true);
  assert.equal(status.sharedStealthSupported, false);
  assert.equal(typeof status.dataInventory, 'object');
  assert.deepEqual(status.dataInventory, { sessions: 0, knowledgeDocuments: 1, applications: 1, offers: 0, modelConfigured: true, apiKeyStored: true });
  assert.equal('apiKey' in status, false);
  const cleared = await deps.router.dispatch('privacy.clear-local-data', { scope: 'all' }, context);
  assert.equal(cleared.ok, true);
  assert.deepEqual(cleared.cleared, ['sessions', 'knowledge', 'career', 'model', 'auth']);
  assert.equal(Object.hasOwn(cleared, 'apiKey'), false);
  assert.deepEqual(cleared.dataInventory, { sessions: 0, knowledgeDocuments: 0, applications: 0, offers: 0, modelConfigured: false, apiKeyStored: false });
  for (const file of [settingsPath, knowledgePath, careerPath, authPath, sessionStorePath]) assert.equal(fs.existsSync(file), false, file);
  assert.deepEqual(JSON.parse(fs.readFileSync(shellSettingsPath, 'utf8')).settings, { sharedStealth: false, minimizeToTray: true, overlayClickThrough: false });
});

test('main can continue directly into the local workspace without exposing credentials', async (t) => {
  const calls = [];
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    auth: {
      login: async (email, password) => { calls.push({ email, password }); return { user: { id: 'local-dev' }, accessToken: 'token', refreshToken: 'refresh', expiresAt: 1 }; },
      getSession: () => null,
      logout: async () => {},
    },
  });
  t.after(() => deps.shutdown());
  const result = await deps.router.dispatch('auth.continue-local', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(result, { user: { id: 'local-dev' }, accessToken: 'token', refreshToken: 'refresh', expiresAt: 1 });
  assert.deepEqual(calls, [{ email: 'local-dev@example.com', password: 'local-dev-password' }]);
});

test('preload event callbacks receive payload without sender metadata and can be removed', () => {
  const fake = fakeBridge();
  const api = preload.installBridge(fake);
  const events = [];
  const remove = api.onEvent((event) => events.push(event));
  assert.equal(typeof remove, 'function');
  const listener = fake.listeners.get('local-rebuild:event');
  listener({ sender: { id: 99 } }, { type: 'transcript.final', text: 'hello' });
  assert.deepEqual(events, [{ type: 'transcript.final', text: 'hello' }]);
  remove();
  assert.equal(fake.listeners.has('local-rebuild:event'), false);
});

test('preload rejects duplicate event listener registration', () => {
  const fake = fakeBridge();
  const api = preload.installBridge(fake);
  const listener = () => {};
  api.onEvent(listener);
  assert.throws(() => api.onEvent(listener), /already registered/);
});

test('main knowledge handlers import, search, toggle, and delete without exposing paths', async (t) => {
  const sourceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-knowledge-main-'));
  const sourcePath = path.join(sourceDirectory, 'resume.md');
  fs.writeFileSync(sourcePath, '# Experience\n\nBuilt an idempotent checkout workflow.');
  const contexts = [];
  const events = [];
  const knowledgeStore = createKnowledgeStore(null, { clock: () => 1700000000000, idFactory: (() => { let value = 0; return () => `doc-${++value}`; })() });
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    electron: { dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [sourcePath] }) } },
    knowledgeStore,
    suggestions: { suggestStream: (_text, context) => { contexts.push(context); return { text: 'Use the project evidence.' }; } },
  });
  t.after(async () => { await deps.shutdown(); fs.rmSync(sourceDirectory, { recursive: true, force: true }); });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  const context = { source: 'renderer', windowId: 1 };
  const imported = await deps.router.dispatch('knowledge.import', {}, context);
  assert.equal(imported.ok, true);
  assert.equal(imported.documents[0].sourceName, 'resume.md');
  assert.equal(JSON.stringify(imported).includes(sourceDirectory), false);
  const searched = await deps.router.dispatch('knowledge.search', { query: 'idempotent checkout' }, context);
  assert.match(searched.results[0].text, /idempotent checkout/);
  await deps.router.dispatch('knowledge.set-enabled', { enabled: true }, context);
  deps.emit({ type: 'transcript.final', text: 'Tell me about the checkout workflow.', timestamp: 2 });
  assert.match(contexts[0].knowledgeContext, /idempotent checkout/);
  const suggestion = events.find((event) => event.type === 'suggestion');
  assert.equal(suggestion.knowledgeSources[0].sourceName, 'resume.md');
  assert.equal('text' in suggestion.knowledgeSources[0], false);
  assert.doesNotMatch(JSON.stringify(suggestion.knowledgeSources), /sourceDirectory/);
  const deleted = await deps.router.dispatch('knowledge.delete', { id: imported.documents[0].id }, context);
  assert.deepEqual(deleted.documents, []);
});

test('main coding answers expose only bounded local knowledge source metadata', async (t) => {
  const events = [];
  const knowledgeStore = createKnowledgeStore(null, { idFactory: (() => { let value = 0; return () => `doc-${++value}`; })() });
  knowledgeStore.importDocument({ sourceName: '/private/project-notes.md', text: 'Use a monotonic stack for next greater element.' });
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    knowledgeStore,
    codingAssistant: { analyze: async ({ knowledgeContext }) => ({ summary: knowledgeContext, code: 'solve();' }) },
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());
  const result = await deps.router.dispatch('coding.analyze-text', { text: 'Given an array, input and output, constraints, find the next greater element.' }, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, true);
  const answer = events.find((event) => event.type === 'coding-answer.result');
  assert.equal(answer.knowledgeSources[0].sourceName, 'project-notes.md');
  assert.equal('text' in answer.knowledgeSources[0], false);
  assert.doesNotMatch(JSON.stringify(answer.knowledgeSources), /monotonic/);
});

test('main manual interview command streams a suggestion and supports cancellation', async (t) => {
  const events = [];
  let resolveSuggestion;
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    suggestions: {
      suggestStream: async (text, context, options) => {
        events.push({ type: 'request', text, context });
        options.onDelta('draft');
        await new Promise((resolve) => { resolveSuggestion = resolve; });
        return { text: 'final coaching', source: 'remote' };
      },
    },
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());
  const context = { source: 'renderer', windowId: 1 };
  const started = await deps.router.dispatch('interview.suggest', { text: 'How do you debug a production incident?', language: 'en' }, context);
  assert.deepEqual(started, { ok: true, started: true });
  assert.deepEqual(events.find((event) => event.type === 'request'), { type: 'request', text: 'How do you debug a production incident?', context: { language: 'en' } });
  const cancelled = await deps.router.dispatch('suggestion.cancel', {}, context);
  assert.deepEqual(cancelled, { ok: true, cancelled: true });
  resolveSuggestion();
  await deps.flushSessionEvents();
  assert.deepEqual(events.find((event) => event.type === 'suggestion.cancelled'), {
    type: 'suggestion.cancelled',
    code: 'SUGGESTION_CANCELLED',
    source: 'manual',
  });
});

test('main reports a sanitized suggestion failure when a provider rejects', async (t) => {
  const events = [];
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    suggestions: { suggestStream: async () => { throw Object.assign(new Error('apiKey=secret'), { code: 'MODEL_PROVIDER_UNAVAILABLE' }); } },
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  await deps.router.dispatch('interview.suggest', { text: 'Tell me about yourself.' }, { source: 'renderer', windowId: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  await deps.flushSessionEvents();

  assert.deepEqual(events.find((event) => event.type === 'suggestion.failed'), {
    type: 'suggestion.failed',
    code: 'SUGGESTION_UNAVAILABLE',
    message: 'Coaching suggestion unavailable.',
    source: 'manual',
  });
  assert.doesNotMatch(JSON.stringify(events), /apiKey|secret/);
});

test('main labels a local fallback after remote coaching fails', async (t) => {
  const events = [];
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    suggestions: { suggestStream: async () => ({ text: '本地规则建议', source: 'local', fallback: true, fallbackCode: 'MODEL_UNAVAILABLE' }) },
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  await deps.router.dispatch('interview.suggest', { text: 'Tell me about yourself.' }, { source: 'renderer', windowId: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  await deps.flushSessionEvents();

  assert.deepEqual(events.find((event) => event.type === 'suggestion.fallback'), {
    type: 'suggestion.fallback',
    code: 'MODEL_UNAVAILABLE',
    message: 'Model unavailable; local coaching used.',
    source: 'manual',
  });
  assert.equal(events.some((event) => event.type === 'suggestion' && event.text === '本地规则建议'), true);
});

test('IPC command allowlist is mirrored by preload validation', async () => {
  const fake = fakeBridge();
  const api = preload.installBridge(fake);
  await api.invoke('auth.get-session', {});
  await api.invoke('app.get-version', {});
  await assert.rejects(() => api.invoke('auth.login', null), /Payload must be an object/);
});

test('preload accepts region OCR and edited Coding commands without widening the bridge', async () => {
  const fake = fakeBridge();
  const api = preload.installBridge(fake);
  assert.deepEqual(await api.invoke('capture.ocr-region', { x: 0, y: 0, width: 100, height: 100 }), ['local-rebuild:invoke', 'capture.ocr-region', { x: 0, y: 0, width: 100, height: 100 }]);
  assert.deepEqual(await api.invoke('coding.analyze-text', { text: 'Solve the array problem.' }), ['local-rebuild:invoke', 'coding.analyze-text', { text: 'Solve the array problem.' }]);
  await assert.rejects(() => api.invoke('capture.ocr-region', { x: -1, y: 0, width: 100, height: 100 }), /positive bounded rectangle/);
});

test('main composes transcription events and enforces secure windows', async (t) => {
  const events = [];
  const provider = { start(options) { this.emit = options.emit; }, pause() { events.push('pause'); }, resume() { events.push('resume'); }, stop() { events.push('stop'); } };
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const deps = createAppDependencies({ idFactory: () => 'session-1', clock: () => 1, transcription: provider, suggestions: { suggest: (text) => ({ text: `suggest:${text}` }) } });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  await deps.router.dispatch('session.start', { title: 'Test' }, { source: 'renderer', windowId: 1 });
  t.after(() => deps.shutdown());
  provider.emit({ type: 'transcript.final', text: 'answer', timestamp: 2 });
  assert.deepEqual(events.filter((event) => ['capture.started', 'transcript.final', 'suggestion'].includes(event?.type)), [{ type: 'capture.started', source: 'local' }, { type: 'transcript.final', text: 'answer', timestamp: 2 }, { type: 'suggestion', text: 'suggest:answer', timestamp: 2 }]);
  assert.equal(events.some((event) => event?.type === 'audio.error'), false);
  await deps.router.dispatch('session.pause', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.resume', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.stop', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(events.filter((event) => typeof event === 'string'), ['pause', 'resume', 'stop']);

  const created = [];
  const electron = { BrowserWindow: class { constructor(options) { this.options = options; this.webContents = { on: () => {}, setWindowOpenHandler: () => {} }; created.push(this); } loadFile() { return Promise.resolve(); } on() {} } };
  const secure = createAppDependencies({ electron });
  secure.createWindow('dashboard', { webPreferences: { nodeIntegration: true, contextIsolation: false, sandbox: false, preload: '/bad' } });
  assert.deepEqual(created[0].options.webPreferences, { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: require('node:path').join(require('node:path').dirname(__dirname), 'apps/desktop/preload/index.cjs') });
});

test('main opens a transparent primary-display picker and routes a selected region into OCR', async (t) => {
  const { EventEmitter } = require('node:events');
  const { pathToFileURL } = require('node:url');
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const created = [];
  let crop;
  class FakeWindow extends EventEmitter {
    constructor(options) {
      super();
      this.options = options;
      this.destroyed = false;
      this.visible = Boolean(options.show);
      this.webContents = new EventEmitter();
      this.webContents.id = created.length + 1;
      this.webContents.mainFrame = {};
      this.webContents.getURL = () => this.url;
      this.webContents.send = () => {};
      this.webContents.setWindowOpenHandler = () => {};
      created.push(this);
    }
    loadFile(file) { this.url = pathToFileURL(file).href; return Promise.resolve(); }
    isDestroyed() { return this.destroyed; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() { this.focused = true; }
    close() { this.destroyed = true; this.emit('closed'); }
    setContentProtection() {}
  }
  const electron = { BrowserWindow: FakeWindow };
  const screen = { getPrimaryDisplay: () => ({ id: 'display-1', bounds: { x: 0, y: 0, width: 800, height: 600 } }) };
  const desktopCapturer = { getSources: async () => [{ display_id: 'display-1', thumbnail: {
    getSize: () => ({ width: 800, height: 600 }),
    crop: (value) => { crop = value; return { toPNG: () => Buffer.from('png') }; },
  } }] };
  const deps = createAppDependencies({ electron, screen, desktopCapturer, screenOcr: { recognize: async () => ({ ok: true, text: 'Two sum', language: 'en', chars: 7 }) } });
  deps.createWindows();
  let handler;
  deps.registerIpc({ handle: (_channel, callback) => { handler = callback; } });
  const invoke = (sender, command, payload = {}) => handler({ sender, senderFrame: sender.mainFrame }, command, payload);
  const dashboard = deps.windows.dashboard;
  const started = await invoke(dashboard.webContents, 'capture.pick-ocr-region');
  assert.deepEqual(started, { ok: true, started: true, bounds: { x: 0, y: 0, width: 800, height: 600 } });
  const picker = deps.windows.regionPicker;
  assert.equal(picker.options.transparent, true);
  assert.equal(picker.options.frame, false);
  assert.equal(picker.options.alwaysOnTop, true);
  assert.equal(picker.url.endsWith('/region-picker.html'), true);
  assert.deepEqual(await invoke(dashboard.webContents, 'capture.region-selected', { x: 0, y: 0, width: 100, height: 100 }), { ok: false, error: { code: 'INVALID_CONTEXT', message: 'Invalid renderer context' } });
  const selected = await invoke(picker.webContents, 'capture.region-selected', { x: 12, y: 24, width: 320, height: 180 });
  assert.equal(selected.ok, true);
  assert.equal(selected.text, 'Two sum');
  assert.deepEqual(crop, { x: 12, y: 24, width: 320, height: 180 });
  assert.equal(deps.windows.regionPicker, null);
  const restarted = await invoke(dashboard.webContents, 'capture.pick-ocr-region');
  assert.equal(restarted.ok, true);
  const cancelled = await invoke(deps.windows.regionPicker.webContents, 'capture.region-cancel');
  assert.deepEqual(cancelled, { ok: true, cancelled: true });
  t.after(() => deps.shutdown());
});

test('main imports PDF knowledge through the cross-platform text extractor', async (t) => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-pdf-'));
  const pdfPath = path.join(directory, 'interview-prep.pdf');
  fs.writeFileSync(pdfPath, Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 44 >>\nstream\nBT\n(Use idempotency keys) Tj\nET\nendstream\nendobj\n%%EOF\n'));
  let dialogOptions;
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    electron: { dialog: { showOpenDialog: async (options) => { dialogOptions = options; return { canceled: false, filePaths: [pdfPath] }; } } },
  });
  t.after(async () => { await deps.shutdown(); fs.rmSync(directory, { recursive: true, force: true }); });

  const imported = await deps.handlers['knowledge.import']();

  assert.equal(imported.ok, true);
  assert.deepEqual(imported.documents.map((document) => document.sourceName), ['interview-prep.pdf']);
  assert.equal(deps.knowledge.search('idempotency keys')[0].sourceName, 'interview-prep.pdf');
  assert.deepEqual(dialogOptions.filters[0].extensions, ['md', 'markdown', 'txt', 'json', 'pdf']);
});

test('main waits for an async model suggestion before stopping the session', async (t) => {
  const events = [];
  const provider = { start(options) { this.emit = options.emit; }, pause() {}, resume() {}, stop() {} };
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const deps = createAppDependencies({
    idFactory: () => 'session-async-coach', clock: () => 1, transcription: provider,
    suggestions: { suggest: async (text) => ({ text: `model:${text}`, source: 'remote', category: 'technical' }) },
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  await deps.router.dispatch('session.start', { title: 'Async coach' }, { source: 'renderer', windowId: 1 });
  t.after(() => deps.shutdown());
  provider.emit({ type: 'transcript.final', text: 'answer', timestamp: 2 });
  await deps.router.dispatch('session.stop', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(events.find((event) => event?.type === 'suggestion'), { type: 'suggestion', text: 'model:answer', source: 'remote', category: 'technical', timestamp: 2 });
});

test('main exposes sanitized local capability diagnostics', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const calls = [];
  const deps = createAppDependencies({ capabilityProbe: (request) => { calls.push(request); return { ok: false, code: 'CAPABILITIES_PARTIAL', summary: { checked: 1, ready: 0, unavailable: 0, needs_configuration: 1 }, checks: { asr: { status: 'needs_configuration', code: 'ASR_MODEL_MISSING', message: 'model path is required' } } }; } });
  const report = await deps.router.dispatch('capabilities.get', { deep: true }, { source: 'renderer', windowId: 1 });
  assert.equal(report.ok, true);
  assert.equal(report.report.code, 'CAPABILITIES_PARTIAL');
  assert.equal(report.report.checks.asr.code, 'ASR_MODEL_MISSING');
  assert.deepEqual(calls, [{ deep: true }]);
  await deps.shutdown();
});

test('main capability diagnostics include sanitized ASR setup details', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const deps = createAppDependencies({
    transcriptionEndpoint: 'http://127.0.0.1:8765/transcribe',
    asrCommand: ['python3', '/private/server.py'],
    capabilityProbe: () => ({ ok: true, code: 'CAPABILITIES_READY', summary: { checked: 4, ready: 4, unavailable: 0, needs_configuration: 0 }, checks: {} }),
  });
  const result = await deps.router.dispatch('capabilities.get', {}, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.report.configuration.asr.mode, 'loopback');
  assert.deepEqual(result.report.configuration.asr.service, { status: 'configured', executable: 'python3' });
  assert.doesNotMatch(JSON.stringify(result), /private/);
  await deps.shutdown();
});

test('main capability refresh rechecks a model directory without restarting the app', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const modelPath = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-asr-model-'));
  fs.rmSync(modelPath, { recursive: true, force: true });
  const deps = createAppDependencies({ whisperModel: modelPath, capabilityProbe: () => ({ ok: true, checks: {}, summary: {} }) });
  try {
    const before = await deps.router.dispatch('capabilities.get', {}, { source: 'renderer', windowId: 1 });
    assert.equal(before.report.configuration.asr.model.status, 'missing');
    fs.mkdirSync(modelPath);
    const after = await deps.router.dispatch('capabilities.get', {}, { source: 'renderer', windowId: 1 });
    assert.equal(after.report.configuration.asr.model.status, 'ready');
  } finally {
    fs.rmSync(modelPath, { recursive: true, force: true });
    await deps.shutdown();
  }
});

test('main saves model settings without exposing the API key and applies them immediately', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  let stored = null;
  let request;
  const deps = createAppDependencies({
    modelSettingsStore: { read: () => stored, write: (value) => { stored = structuredClone(value); } },
    codingAssistantFetch: async (_url, options) => { request = { options, body: JSON.parse(options.body) }; return new Response(JSON.stringify({ summary: 'Use a hash map.', code: 'return answer;' }), { status: 200 }); },
  });
  t.after(() => deps.shutdown());

  const saved = await deps.router.dispatch('settings.save-model', { endpoint: 'https://model.example/v1/coding', apiKey: 'secret-key', model: 'coder' }, { source: 'renderer', windowId: 1 });
  assert.equal(saved.profiles.interview.endpoint, 'https://model.example/v1/coding');
  assert.equal(saved.profiles.coding.model, 'coder');
  assert.equal(saved.profiles.transcription.hasApiKey, true);
  assert.equal(saved.configured, true);
  assert.doesNotMatch(JSON.stringify(saved), /secret-key/);
  assert.deepEqual(await deps.router.dispatch('settings.get-model', {}, { source: 'renderer', windowId: 1 }), saved);
  const result = await deps.coding.analyze({ text: 'Given an array. Input and output. Constraints: n <= 10^5.', language: 'javascript' });
  assert.equal(result.summary, 'Use a hash map.');
  assert.equal(request.options.headers.authorization, 'Bearer secret-key');
  assert.equal(request.body.type, 'coding-assistant');
  assert.equal(stored.apiKey, 'secret-key');
});

test('main routes interview and coding requests to their independent model profiles', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const calls = [];
  const stored = {
    profiles: {
      interview: { endpoint: 'https://coach.example/v1', apiKey: 'coach-secret', model: 'coach' },
      coding: { endpoint: 'https://coder.example/v1', apiKey: 'coding-secret', model: 'coder' },
      transcription: { endpoint: 'https://speech.example/v1', apiKey: 'speech-secret', model: 'speech' },
    },
  };
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), authorization: options.headers.authorization, body: JSON.parse(options.body) });
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify({ text: 'Use STAR.', framework: ['Situation'] }) } }] }), { status: 200 });
  };
  const deps = createAppDependencies({ modelSettingsStore: { read: () => stored, write: () => {} }, assistantFetch: fetchImpl, codingAssistantFetch: fetchImpl });
  t.after(() => deps.shutdown());

  const interview = await deps.suggestions.suggest('Tell me about a project you led.', { language: 'English' });
  const coding = await deps.coding.analyze({ text: 'Given an array, return the two sum. Input and output. Constraints: n <= 10^5.', language: 'javascript' });
  assert.equal(interview.text, 'Use STAR.');
  assert.equal(coding.ok, true);
  assert.equal(calls[0].url, 'https://coach.example/v1/chat/completions');
  assert.equal(calls[0].authorization, 'Bearer coach-secret');
  assert.equal(calls[1].url, 'https://coder.example/v1/chat/completions');
  assert.equal(calls[1].authorization, 'Bearer coding-secret');
  assert.doesNotMatch(JSON.stringify(await deps.router.dispatch('settings.get-model', {}, { source: 'renderer', windowId: 1 })), /coach-secret|coding-secret|speech-secret/);
});

test('main tests only the selected profile and preserves unrelated saved keys', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  let request;
  const deps = createAppDependencies({
    modelSettingsStore: { read: () => ({ profiles: {
      interview: { endpoint: 'https://coach.example/v1', apiKey: 'coach-secret', model: 'coach' },
      coding: { endpoint: 'https://coder.example/v1', apiKey: 'coding-secret', model: 'coder' },
      transcription: { endpoint: 'https://speech.example/v1', apiKey: 'speech-secret', model: 'speech' },
    } }), write() {} },
    modelProviderFetch: async (url, options) => { request = { url: String(url), options }; return new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 }); },
  });
  t.after(() => deps.shutdown());
  const result = await deps.router.dispatch('settings.test-model', { profile: 'coding', endpoint: 'https://new-coder.example/v1', apiKey: '', model: 'new-coder' }, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(request.url, 'https://new-coder.example/v1/chat/completions');
  assert.equal(request.options.headers.authorization, 'Bearer coding-secret');
  assert.doesNotMatch(JSON.stringify(result), /coach-secret|coding-secret|speech-secret/);
});

test('main persists a successful model test for the matching saved profile', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  let stored = {
    profiles: {
      interview: { endpoint: 'https://coach.example/v1', apiKey: 'coach-secret', model: 'coach' },
      coding: { endpoint: 'https://coder.example/v1', apiKey: 'coding-secret', model: 'coder' },
      transcription: { endpoint: 'https://speech.example/v1', apiKey: 'speech-secret', model: 'speech' },
    },
  };
  const settingsStore = { read: () => stored, write: (value) => { stored = value; return value; } };
  const deps = createAppDependencies({
    modelSettingsStore: settingsStore,
    clock: () => 1766390400000,
    modelProviderFetch: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'OK' } }] }), { status: 200 }),
  });
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('settings.test-model', { profile: 'coding', endpoint: 'https://coder.example/v1', apiKey: '', model: 'coder', protocol: 'auto' }, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.connection.state, 'success');
  assert.equal(result.connection.testedAt, '2025-12-22T08:00:00.000Z');
  assert.equal(stored.profiles.coding.connection.state, 'success');
  assert.equal(stored.profiles.coding.connection.fingerprint.length, 64);
  assert.doesNotMatch(JSON.stringify(result), /coding-secret|coach-secret|speech-secret/);

  const reloaded = createAppDependencies({ modelSettingsStore: settingsStore });
  t.after(() => reloaded.shutdown());
  const settings = await reloaded.router.dispatch('settings.get-model', {}, { source: 'renderer', windowId: 1 });
  assert.equal(settings.profiles.coding.connection.state, 'success');
  assert.equal(settings.profiles.coding.connection.protocol, 'openai-chat');
  assert.doesNotMatch(JSON.stringify(settings), /coding-secret|coach-secret|speech-secret/);
});

test('main runs configured alternate Coding models in parallel and broadcasts a redacted comparison', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  const calls = [];
  const deps = createAppDependencies({
    modelSettingsStore: { read: () => null, write: () => {} },
    codingAssistantFetch: async (url, options) => {
      calls.push(url);
      const body = JSON.parse(options.body);
      return new Response(JSON.stringify({ summary: `answer from ${body.model}`, code: `return '${body.model}';` }), { status: 200 });
    },
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());
  const context = { source: 'renderer', windowId: 1 };
  const saved = await deps.router.dispatch('settings.save-model', {
    endpoint: 'https://primary.example/v1/coding', apiKey: 'primary-secret', model: 'primary',
    alternates: [{ endpoint: 'https://alternate.example/v1/coding', apiKey: 'alternate-secret', model: 'alternate' }],
  }, context);
  assert.equal(saved.alternates[0].model, 'alternate');
  const result = await deps.router.dispatch('coding.analyze-text', { text: 'Given an array. Input and output. Constraints: n <= 10^5.', language: 'javascript' }, context);
  assert.equal(result.answer.summary, 'answer from primary');
  const comparison = events.find((event) => event.type === 'coding-answer.comparison');
  assert.equal(comparison.variants.length, 2);
  assert.deepEqual(comparison.variants.map((variant) => variant.model).sort(), ['alternate', 'primary']);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(JSON.stringify(comparison), /secret/);
});

test('main returns a structured review for a saved session without transcript text', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const deps = createAppDependencies({
    auth: { getSession: () => ({ accessToken: 'token' }) },
    sessionApi: { list: async () => [{ id: 'saved-1', metadata: { title: 'Practice' }, startedAt: 100, stoppedAt: 500, events: [{ type: 'transcript.final', text: 'private question', timestamp: 200 }, { type: 'interview.question-detected', category: 'technical', timestamp: 201 }] }] },
  });
  t.after(() => deps.shutdown());
  const result = await deps.router.dispatch('session.review', { id: 'saved-1' }, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.review.sessionId, 'saved-1');
  assert.equal(result.review.questionCount, 1);
  assert.equal(result.review.questionGroups.length, 1);
  assert.equal(result.review.questionGroups[0].category, 'technical');
  assert.equal(result.review.questionGroups[0].hasFinalAnswer, false);
  assert.doesNotMatch(JSON.stringify(result), /private question/);
  const missing = await deps.router.dispatch('session.review', { id: 'missing' }, { source: 'renderer', windowId: 1 });
  assert.deepEqual(missing, { ok: false, error: { code: 'SESSION_NOT_FOUND', message: 'Session was not found.' } });
});

test('main exposes capability trends and in-memory resume optimization', async (t) => {
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    session: { getSnapshot: () => ({ id: 'current', metadata: { title: 'Practice' }, startedAt: 1, stoppedAt: 2, events: [{ type: 'transcript.final', text: 'private answer' }, { type: 'interview.question-detected', category: 'behavioral' }] }), start() {}, pause() {}, resume() {}, stop() {}, subscribe() { return () => {}; } },
  });
  t.after(() => deps.shutdown());
  const context = { source: 'renderer', windowId: 1 };
  const dashboard = await deps.router.dispatch('capability.get-dashboard', {}, context);
  assert.equal(dashboard.ok, true);
  assert.equal(dashboard.dashboard.sessionCount, 1);
  assert.equal(JSON.stringify(dashboard).includes('private answer'), false);
  const resume = await deps.router.dispatch('resume.optimize', { text: '- Built API\n- Reduced latency by 40%', targetRole: 'Backend Engineer' }, context);
  assert.equal(resume.ok, true);
  assert.equal(resume.metricsCount, 1);
  assert.equal(resume.score > 0, true);
});

test('main exposes a local career board for applications and offers', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const deps = createAppDependencies({ careerPath: null, careerIdFactory: (() => { let value = 0; return () => `career-${++value}`; })() });
  t.after(() => deps.shutdown());
  const context = { source: 'renderer', windowId: 1 };
  const added = await deps.router.dispatch('career.add-application', { company: 'Acme', role: 'Engineer', stage: 'screen' }, context);
  assert.equal(added.ok, true);
  assert.equal(added.applications[0].company, 'Acme');
  const applicationId = added.applications[0].id;
  const withOffer = await deps.router.dispatch('career.add-offer', { applicationId, company: 'Acme', role: 'Engineer', compensation: '$180k' }, context);
  assert.equal(withOffer.offers[0].compensation, '$180k');
  const updated = await deps.router.dispatch('career.update-application', { id: applicationId, nextAction: 'Schedule onsite', nextActionAt: '2027-01-15', status: 'paused' }, context);
  assert.equal(updated.applications[0].nextAction, 'Schedule onsite');
  assert.equal(updated.applications[0].nextActionAt, '2027-01-15');
  assert.equal(updated.applications[0].status, 'paused');
  const updatedOffer = await deps.router.dispatch('career.update-offer', { id: withOffer.offers[0].id, status: 'accepted', location: 'Remote' }, context);
  assert.equal(updatedOffer.offers[0].status, 'accepted');
  assert.equal(updatedOffer.offers[0].location, 'Remote');
  const removed = await deps.router.dispatch('career.delete-application', { id: applicationId }, context);
  assert.deepEqual(removed.applications, []);
  assert.deepEqual(removed.offers, []);
});

test('main tests model settings without persisting and reuses only the saved key when input is blank', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const stored = { endpoint: 'https://saved.example/v1', apiKey: 'saved-secret', model: 'saved-model' };
  let request;
  let writes = 0;
  const deps = createAppDependencies({
    modelSettingsStore: { read: () => structuredClone(stored), write: () => { writes += 1; } },
    modelProviderFetch: async (url, options) => {
      request = { url: String(url), options, body: JSON.parse(options.body) };
      return new Response(JSON.stringify({ id: 'probe', choices: [{ message: { content: 'OK' } }] }), { status: 200 });
    },
  });
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('settings.test-model', { endpoint: 'https://new.example/v1', apiKey: '', model: 'new-model' }, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, true);
  assert.equal(result.code, 'MODEL_CONNECTION_OK');
  assert.equal(request.url, 'https://new.example/v1/chat/completions');
  assert.equal(request.options.headers.authorization, 'Bearer saved-secret');
  assert.equal(request.body.model, 'new-model');
  assert.equal(writes, 0);
  assert.equal(stored.apiKey, 'saved-secret');
  assert.doesNotMatch(JSON.stringify(result), /saved-secret|new-secret|Bearer/i);
});

test('main OCR captures the primary display in memory and broadcasts only the result', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  let captureOptions;
  let receivedPng;
  const deps = createAppDependencies({
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 1280, height: 720 } }) },
    desktopCapturer: {
      getSources: async (options) => {
        captureOptions = options;
        return [{ display_id: '7', thumbnail: { toPNG: () => Buffer.from('png-bytes') } }];
      },
    },
    screenOcr: {
      recognize: async ({ png }) => { receivedPng = png; return { ok: true, text: '状态解释', language: 'chi_sim+eng', chars: 4 }; },
    },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('capture.ocr-screen', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(result, { ok: true, text: '状态解释', language: 'chi_sim+eng', chars: 4 });
  assert.deepEqual(captureOptions, { types: ['screen'], thumbnailSize: { width: 1280, height: 720 } });
  assert.deepEqual(receivedPng, Buffer.from('png-bytes'));
  assert.deepEqual(events.map((event) => event.type), ['screen-ocr.started', 'screen-ocr.result']);
  assert.equal(events.some((event) => event.dataUrl), false);
});

test('main auto OCR only analyzes changed screen text and exposes watch status', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  const requests = [];
  const texts = ['Two\nSum', ' Two Sum ', 'Three Sum'];
  const timer = { setTimeout: () => 1, clearTimeout: () => {} };
  const deps = createAppDependencies({
    ocrWatchTimer: timer,
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 1280, height: 720 } }) },
    desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail: { toPNG: () => Buffer.from('png-bytes') } }] },
    screenOcr: { recognize: async () => ({ ok: true, text: texts.shift(), language: 'eng', chars: 8 }) },
    codingAssistant: { analyze: async (value) => { requests.push(value); return { summary: `answer:${value.text}`, code: 'return answer;' }; } },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const started = await deps.router.dispatch('capture.ocr-watch-start', { intervalMs: 2000 }, { source: 'renderer', windowId: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  await deps.ocrWatch.poll();
  await deps.ocrWatch.poll();

  assert.equal(started.running, true);
  assert.equal((await deps.router.dispatch('capture.ocr-watch-status', {}, { source: 'renderer', windowId: 1 })).running, true);
  assert.deepEqual(requests.map((request) => ({ text: request.text, source: request.source })), [
    { text: 'Two Sum', source: 'screen-ocr-auto' },
    { text: 'Three Sum', source: 'screen-ocr-auto' },
  ]);
  assert.equal(events.filter((event) => event.type === 'ocr-watch.changed').length, 2);
  assert.equal(events.filter((event) => event.type === 'ocr-watch.unchanged').length, 1);

  const stopped = await deps.router.dispatch('session.stop', {}, { source: 'renderer', windowId: 1 });
  assert.equal((await deps.router.dispatch('capture.ocr-watch-status', {}, { source: 'renderer', windowId: 1 })).running, false);
  assert.equal(stopped.state, 'idle');
});

test('main auto OCR aborts an in-flight Coding answer when the screen changes', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  const texts = ['Old question', 'New question'];
  let aborted = false;
  const timer = { setTimeout: () => 1, clearTimeout: () => {} };
  const deps = createAppDependencies({
    ocrWatchTimer: timer,
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 1280, height: 720 } }) },
    desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail: { toPNG: () => Buffer.from('png-bytes') } }] },
    screenOcr: { recognize: async () => ({ ok: true, text: texts.shift(), language: 'eng', chars: 12 }) },
    codingAssistant: {
      analyze: ({ signal }) => new Promise((resolve, reject) => {
        signal?.addEventListener('abort', () => { aborted = true; reject(Object.assign(new Error('cancelled'), { name: 'AbortError' })); }, { once: true });
        setTimeout(() => resolve({ summary: 'old answer', code: 'return old;' }), 100);
      }),
    },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  await deps.router.dispatch('capture.ocr-watch-start', { intervalMs: 2000 }, { source: 'renderer', windowId: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  await deps.ocrWatch.poll();
  await new Promise((resolve) => setImmediate(resolve));
  await deps.ocrWatch.poll();
  await new Promise((resolve) => setImmediate(resolve));

  assert.equal(aborted, true);
  assert.equal(events.some((event) => event.type === 'coding-answer.failed' && event.code === 'CODING_ASSISTANT_CANCELLED'), true);
});

test('main OCR sends recognized coding text to the configured assistant and broadcasts the answer', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  let request;
  const deps = createAppDependencies({
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 1280, height: 720 } }) },
    desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail: { toPNG: () => Buffer.from('png-bytes') } }] },
    screenOcr: { recognize: async () => ({ ok: true, text: 'Given an array and target, return two indices.', language: 'eng', chars: 46 }) },
    codingAssistant: { analyze: async (value) => { request = value; return { title: 'Two sum', summary: 'Use a hash map.', approach: ['Scan once'], code: 'return result;', complexity: { time: 'O(n)', space: 'O(n)' } }; } },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('capture.ocr-screen', {}, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, true);
  assert.deepEqual(result.coding, { ok: true, title: 'Two sum', summary: 'Use a hash map.', approach: ['Scan once'], code: 'return result;', complexity: { time: 'O(n)', space: 'O(n)' } });
  const { signal: _signal, ...requestWithoutSignal } = request;
  assert.deepEqual(requestWithoutSignal, { text: 'Given an array and target, return two indices.', language: 'eng', source: 'screen-ocr' });
  assert.deepEqual(events.map((event) => event.type), ['screen-ocr.started', 'screen-ocr.result', 'coding-answer.started', 'coding-answer.result']);
  assert.equal(events.some((event) => event.png || event.dataUrl || event.screenshot), false);
});

test('main OCR forwards coding answer deltas and keeps only the final answer as a result event', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  const deps = createAppDependencies({
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 640, height: 360 } }) },
    desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail: { toPNG: () => Buffer.from('png') } }] },
    screenOcr: { recognize: async () => ({ ok: true, text: 'Given an array, return duplicates. Input output constraints.', language: 'eng', chars: 58 }) },
    codingAssistant: { analyzeStream: async ({ onDelta }) => { onDelta('{"summary":"'); onDelta('Use a set."}'); return { summary: 'Use a set.', code: 'solve();' }; } },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('capture.ocr-screen', {}, { source: 'renderer', windowId: 1 });
  assert.equal(result.coding.ok, true);
  assert.deepEqual(events.filter((event) => event.type.startsWith('coding-answer')).map((event) => event.type), ['coding-answer.started', 'coding-answer.delta', 'coding-answer.delta', 'coding-answer.result']);
  assert.deepEqual(events.filter((event) => event.type === 'coding-answer.delta').map((event) => event.text), ['{"summary":"', 'Use a set."}']);
});

test('main OCR keeps the recognized text when the coding assistant fails', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  const deps = createAppDependencies({
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 320, height: 80 } }) },
    desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail: { toPNG: () => Buffer.from('png') } }] },
    screenOcr: { recognize: async () => ({ ok: true, text: 'Solve the graph problem.', language: 'eng', chars: 24 }) },
    codingAssistant: { analyze: async () => { throw new Error('remote unavailable'); } },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const result = await deps.ocrPrimaryDisplay();
  assert.equal(result.ok, true);
  assert.equal(result.text, 'Solve the graph problem.');
  assert.deepEqual(result.coding, { ok: false, code: 'CODING_ASSISTANT_UNAVAILABLE', status: 'unavailable' });
  assert.equal(events.at(-1).type, 'coding-answer.failed');
  assert.equal(events.at(-1).code, 'CODING_ASSISTANT_UNAVAILABLE');
});

test('main OCR rejects concurrent work and permits a later request', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  let release;
  let calls = 0;
  const deps = createAppDependencies({
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 320, height: 80 } }) },
    desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail: { toPNG: () => Buffer.from('png') } }] },
    screenOcr: { recognize: async () => { calls += 1; return new Promise((resolve) => { release = resolve; }); } },
  });
  t.after(() => deps.shutdown());

  const first = deps.ocrPrimaryDisplay();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(await deps.ocrPrimaryDisplay(), { ok: false, error: { code: 'OCR_BUSY', message: 'Screen OCR is already running.' } });
  release({ ok: true, text: 'first', language: 'eng', chars: 5 });
  assert.deepEqual(await first, { ok: true, text: 'first', language: 'eng', chars: 5 });
  assert.equal(calls, 1);
});

test('main compares configured coding models even when one alternate fails', async (t) => {
  const events = [];
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    modelSettingsStore: { read: () => ({ endpoint: 'https://primary.example.test/v1/coding', model: 'primary', protocol: 'auto', alternates: [{ endpoint: 'https://alternate.example.test/v1/coding', model: 'alternate', protocol: 'auto' }] }) },
    codingAssistantFetch: async (url) => {
      if (String(url).includes('alternate')) throw new Error('alternate unavailable');
      return new Response(JSON.stringify({ output: { summary: 'Use a set.', code: 'solve();' } }), { status: 200 });
    },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('coding.analyze-text', { text: 'Given an array, return the duplicate. Input and output are defined. Constraints: n <= 100.' }, { source: 'renderer', windowId: 1 });
  assert.equal(result.answer.ok, true);
  const comparison = events.find((event) => event.type === 'coding-answer.comparison');
  assert.equal(comparison.variants.length, 2);
  assert.equal(comparison.variants[0].model, 'primary');
  assert.equal(comparison.variants[1].model, 'alternate');
  assert.equal(comparison.variants[1].code, 'CODING_ASSISTANT_UNAVAILABLE');
});

test('main cancellation aborts the primary and all alternate coding requests', async (t) => {
  const events = [];
  const signals = [];
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    modelSettingsStore: { read: () => ({ endpoint: 'https://primary.example.test/v1/coding', model: 'primary', protocol: 'auto', alternates: [{ endpoint: 'https://alternate.example.test/v1/coding', model: 'alternate', protocol: 'auto' }] }) },
    codingAssistantFetch: async (_url, options) => {
      signals.push(options.signal);
      await new Promise((resolve, reject) => options.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true }));
      return new Response('{}', { status: 200 });
    },
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const pending = deps.router.dispatch('coding.analyze-text', { text: 'Given an array, return the duplicate. Input and output are defined. Constraints: n <= 100.' }, { source: 'renderer', windowId: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(signals.length, 2);
  assert.deepEqual(await deps.router.dispatch('coding.cancel', {}, { source: 'renderer', windowId: 1 }), { ok: true, cancelled: true });
  const result = await pending;
  assert.equal(result.answer.code, 'CODING_ASSISTANT_CANCELLED');
  assert.equal(signals.every((signal) => signal.aborted), true);
  assert.deepEqual(events.map((event) => event.type), ['coding-answer.started', 'coding-answer.failed']);
});

test('main OCR clears in-flight state after failure so the next request can run', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  let calls = 0;
  const deps = createAppDependencies({
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 320, height: 80 } }) },
    desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail: { toPNG: () => Buffer.from('png') } }] },
    screenOcr: { recognize: async () => ++calls === 1 ? { ok: false, code: 'OCR_TIMEOUT' } : { ok: true, text: 'retry', language: 'eng', chars: 5 } },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  assert.deepEqual((await deps.ocrPrimaryDisplay()).error.code, 'OCR_TIMEOUT');
  assert.deepEqual(await deps.ocrPrimaryDisplay(), { ok: true, text: 'retry', language: 'eng', chars: 5 });
  assert.equal(calls, 2);
  assert.deepEqual(events.map((event) => event.type), ['screen-ocr.started', 'screen-ocr.failed', 'screen-ocr.started', 'screen-ocr.result']);
});

test('main OCR can target a non-primary display without exposing captured pixels', async (t) => {
  const events = [];
  let captureOptions;
  let cropRequest;
  const displays = [
    { id: 'display-1', bounds: { x: 0, y: 0, width: 1280, height: 720 } },
    { id: 'display-2', bounds: { x: -1920, y: 0, width: 1920, height: 1080 } },
  ];
  const thumbnail = {
    getSize: () => ({ width: 1920, height: 1080 }),
    toPNG: () => Buffer.from('secondary-png'),
    crop: (rectangle) => { cropRequest = rectangle; return { toPNG: () => Buffer.from('secondary-crop') }; },
  };
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    screen: { getPrimaryDisplay: () => displays[0], getAllDisplays: () => displays },
    desktopCapturer: {
      getSources: async (options) => { captureOptions = options; return [{ display_id: 'display-2', thumbnail }]; },
    },
    screenOcr: { recognize: async ({ png }) => ({ ok: true, text: png.toString(), language: 'eng', chars: png.length }) },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const full = await deps.router.dispatch('capture.ocr-screen', { displayId: 'display-2' }, { source: 'renderer', windowId: 1 });
  assert.equal(full.text, 'secondary-png');
  assert.deepEqual(captureOptions, { types: ['screen'], thumbnailSize: { width: 1920, height: 1080 } });
  assert.equal(events[0].display, 'display-2');
  assert.equal(events.some((event) => event.dataUrl || event.png), false);

  const region = await deps.router.dispatch('capture.ocr-region', { displayId: 'display-2', x: 100, y: 200, width: 800, height: 400 }, { source: 'renderer', windowId: 1 });
  assert.equal(region.text, 'secondary-crop');
  assert.deepEqual(cropRequest, { x: 100, y: 200, width: 800, height: 400 });
});

test('main OCR crops a bounded region before recognition and reuses the coding pipeline', async (t) => {
  const events = [];
  let cropRequest;
  const thumbnail = {
    getSize: () => ({ width: 1600, height: 900 }),
    crop: (rectangle) => { cropRequest = rectangle; return { toPNG: () => Buffer.from('cropped-png') }; },
  };
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    screen: { getPrimaryDisplay: () => ({ id: 7, bounds: { width: 3200, height: 1800 } }) },
    desktopCapturer: { getSources: async () => [{ display_id: '7', thumbnail }] },
    screenOcr: { recognize: async ({ png }) => ({ ok: true, text: png.toString() === 'cropped-png' ? 'Two sum input output' : 'wrong', language: 'eng', chars: 20 }) },
    codingAssistant: { analyze: async ({ text }) => ({ summary: `answer:${text}`, code: 'return answer;' }) },
    clock: () => 100,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('capture.ocr-region', { x: 100, y: 200, width: 800, height: 400 }, { source: 'renderer', windowId: 1 });

  assert.equal(result.ok, true);
  assert.deepEqual(cropRequest, { x: 50, y: 100, width: 400, height: 200 });
  assert.equal(result.text, 'Two sum input output');
  assert.equal(result.coding.summary, 'answer:Two sum input output');
  assert.equal(events.some((event) => event.type === 'screen-ocr.result' && event.region), true);
});

test('display topology changes are broadcast and listeners are removed on shutdown', async () => {
  const events = [];
  const listeners = new Map();
  const displays = [{ id: 'primary', bounds: { x: 0, y: 0, width: 1920, height: 1080 } }];
  const screen = {
    getPrimaryDisplay: () => displays[0],
    getAllDisplays: () => displays,
    on: (eventName, listener) => listeners.set(eventName, listener),
    removeListener: (eventName, listener) => { if (listeners.get(eventName) === listener) listeners.delete(eventName); },
  };
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({ screen });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };

  displays.push({ id: 'secondary', bounds: { x: -2560, y: 0, width: 2560, height: 1440 } });
  listeners.get('display-added')();
  assert.deepEqual(events.at(-1), {
    type: 'capture.displays-changed',
    displays: [
      { id: 'primary', bounds: { x: 0, y: 0, width: 1920, height: 1080 }, primary: true },
      { id: 'secondary', bounds: { x: -2560, y: 0, width: 2560, height: 1440 }, primary: false },
    ],
    reason: 'display-added',
    timestamp: events.at(-1).timestamp,
  });

  await deps.shutdown();
  assert.equal(listeners.size, 0);
});

test('Electron startup defers screen listeners until app ready', async () => {
  const listeners = new Map();
  let resolveReady;
  const screen = {
    getPrimaryDisplay: () => ({ id: 'primary', bounds: { x: 0, y: 0, width: 1920, height: 1080 } }),
    getAllDisplays: () => [{ id: 'primary', bounds: { x: 0, y: 0, width: 1920, height: 1080 } }],
    on: (eventName, listener) => listeners.set(eventName, listener),
    removeListener: (eventName, listener) => { if (listeners.get(eventName) === listener) listeners.delete(eventName); },
  };
  const electron = {
    app: {
      whenReady: () => new Promise((resolve) => { resolveReady = resolve; }),
      on: () => {},
      getPath: () => '/tmp',
      getVersion: () => '0.1.0',
      quit: () => {},
    },
    ipcMain: { handle: () => {} },
    screen,
    desktopCapturer: {},
    BrowserWindow: class {
      constructor() { this.webContents = { on: () => {}, setWindowOpenHandler: () => {} }; }
      loadFile() { return Promise.resolve(); }
      on() {}
    },
  };
  const localApi = { start: async () => {}, stop: async () => {}, address: () => ({ host: '127.0.0.1', port: 0 }) };
  const deps = require('../apps/desktop/main/index.cjs').runElectronApp({ ...electron, __localApi: localApi });
  assert.equal(listeners.size, 0);
  resolveReady();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(listeners.size, 3);
  await deps.shutdown();
});

test('screenshots use the selected display dimensions instead of a fixed thumbnail size', async (t) => {
  let captureOptions;
  const display = { id: 'ultrawide', bounds: { x: -3440, y: 0, width: 3440, height: 1440 } };
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display] },
    desktopCapturer: { getSources: async (options) => { captureOptions = options; return [{ display_id: 'ultrawide', thumbnail: { toDataURL: () => 'data:image/png;base64,fixture' } }]; } },
  });
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('capture.take-screenshot', { displayId: 'ultrawide' }, { source: 'renderer', windowId: 1 });
  assert.equal(result.ok, true);
  assert.deepEqual(captureOptions, { types: ['screen'], thumbnailSize: { width: 3440, height: 1440 } });
});

test('main normalizes fractional OCR regions and rejects regions outside the selected display', async (t) => {
  const thumbnail = {
    getSize: () => ({ width: 1000, height: 800 }),
    crop: (rectangle) => ({ toPNG: () => Buffer.from(JSON.stringify(rectangle)) }),
  };
  const display = { id: 'display-1', bounds: { x: 0, y: 0, width: 1000, height: 800 } };
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    screen: { getPrimaryDisplay: () => display, getAllDisplays: () => [display] },
    desktopCapturer: { getSources: async () => [{ display_id: 'display-1', thumbnail }] },
    screenOcr: { recognize: async ({ png }) => ({ ok: true, text: png.toString(), language: 'eng', chars: png.length }) },
  });
  t.after(() => deps.shutdown());

  const normalized = await deps.router.dispatch('capture.ocr-region', { displayId: 'display-1', x: 10.9, y: 20.8, width: 100.7, height: 50.4 }, { source: 'renderer', windowId: 1 });
  assert.deepEqual(normalized.region, { x: 10, y: 20, width: 100, height: 50 });
  const invalid = await deps.router.dispatch('capture.ocr-region', { displayId: 'display-1', x: 950, y: 0, width: 100, height: 10 }, { source: 'renderer', windowId: 1 });
  assert.equal(invalid.ok, false);
  assert.equal(invalid.error.code, 'INVALID_REGION');
});

test('edited Coding text returns a safe local configuration result without a model', async (t) => {
  const events = [];
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({ clock: () => 100 });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());

  const result = await deps.router.dispatch('coding.analyze-text', { text: 'Given an array, return the input output and constraints.' }, { source: 'renderer', windowId: 1 });

  assert.equal(result.ok, true);
  assert.equal(result.answer.ok, false);
  assert.equal(result.answer.code, 'CODING_ASSISTANT_UNAVAILABLE');
  assert.equal(result.answer.status, 'unconfigured');
  assert.equal(events.at(-1).type, 'coding-answer.result');
  assert.match(events.at(-1).text, /not configured|尚未配置/i);
});

test('main registers and unregisters the screen OCR shortcut', () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const deps = createAppDependencies();
  let registration;
  let unregistered;
  const globalShortcut = {
    register: (accelerator, callback) => { registration = { accelerator, callback }; return true; },
    unregister: (accelerator) => { unregistered = accelerator; },
  };
  assert.equal(deps.registerScreenOcrShortcut(globalShortcut), true);
  assert.equal(registration.accelerator, 'CommandOrControl+Shift+O');
  assert.equal(deps.registerScreenOcrShortcut(globalShortcut), false);
  deps.unregisterScreenOcrShortcut(globalShortcut);
  assert.equal(unregistered, 'CommandOrControl+Shift+O');
});

test('desktop shell protects windows and toggles Boss Key visibility', async (t) => {
  const calls = [];
  class FakeWindow {
    constructor(options) {
      this.options = options;
      this.visible = Boolean(options.show);
      this.contentProtection = null;
      this.ignoreMouseEvents = null;
      this.handlers = new Map();
      this.webContents = {
        on: () => {},
        setWindowOpenHandler: () => {},
        getURL: () => 'file:///dashboard',
      };
    }
    isDestroyed() { return false; }
    loadFile() { return Promise.resolve(); }
    on(name, handler) { this.handlers.set(name, handler); }
    setContentProtection(enabled) { this.contentProtection = enabled; calls.push({ type: 'content-protection', enabled }); }
    setIgnoreMouseEvents(ignore, options) { this.ignoreMouseEvents = { ignore, options }; calls.push({ type: 'ignore-mouse-events', ignore, options }); }
    show() { this.visible = true; calls.push({ type: 'show' }); }
    hide() { this.visible = false; calls.push({ type: 'hide' }); }
    focus() { calls.push({ type: 'focus' }); }
  }
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    platform: 'win32',
    electron: { BrowserWindow: FakeWindow },
    shellSettingsStore: {
      read: () => ({ sharedStealth: true, minimizeToTray: true }),
      write: (settings) => settings,
    },
  });
  t.after(() => deps.shutdown());
  const windows = deps.createWindows();
  assert.equal(windows.dashboard.contentProtection, true);
  assert.equal(windows.overlay.contentProtection, true);
  const clickThrough = await deps.router.dispatch('overlay.set-click-through', { enabled: true }, { source: 'renderer', windowId: 1 });
  assert.equal(clickThrough.ok, true);
  assert.equal(clickThrough.overlayClickThrough, true);
  assert.deepEqual(windows.overlay.ignoreMouseEvents, { ignore: true, options: { forward: true } });
  assert.equal(deps.getShellStatus().overlayClickThrough, true);
  const clickThroughOff = await deps.router.dispatch('overlay.set-click-through', { enabled: false }, { source: 'renderer', windowId: 1 });
  assert.equal(clickThroughOff.ok, true);
  assert.deepEqual(windows.overlay.ignoreMouseEvents, { ignore: false, options: { forward: true } });
  assert.equal(deps.getShellStatus().sharedStealth, true);
  const hidden = await deps.router.dispatch('window.toggle-boss-key', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(hidden, { ok: true, hidden: true });
  assert.equal(windows.dashboard.visible, false);
  assert.equal(windows.overlay.visible, false);
  const shown = await deps.router.dispatch('window.toggle-boss-key', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(shown, { ok: true, hidden: false });
  assert.equal(windows.dashboard.visible, true);
  assert.equal(windows.overlay.visible, true);
  const privacy = await deps.router.dispatch('privacy.set-shared-stealth', { enabled: false }, { source: 'renderer', windowId: 1 });
  assert.equal(privacy.ok, true);
  assert.equal(privacy.sharedStealth, false);
  assert.equal(windows.dashboard.contentProtection, false);
  assert.equal(windows.overlay.contentProtection, false);
  assert.equal(calls.filter((call) => call.type === 'content-protection').length >= 4, true);
});

test('desktop shell registers the OCR, Boss Key and overlay shortcuts', () => {
  const registered = new Map();
  const globalShortcut = {
    register: (accelerator, callback) => { registered.set(accelerator, callback); return true; },
    unregister: (accelerator) => registered.delete(accelerator),
  };
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({ platform: 'win32' });
  try {
    assert.deepEqual(deps.registerDesktopShortcuts(globalShortcut), [
      'CommandOrControl+Shift+O',
      'CommandOrControl+Shift+H',
      'CommandOrControl+Shift+T',
    ]);
    assert.equal(registered.size, 3);
    registered.get('CommandOrControl+Shift+H')();
    assert.equal(deps.getShellStatus().bossKeyHidden, true);
    registered.get('CommandOrControl+Shift+H')();
    assert.equal(deps.getShellStatus().bossKeyHidden, false);
  } finally {
    deps.shutdown();
  }
});

test('desktop shell protects the temporary OCR region picker from sharing', async () => {
  class FakeWindow {
    constructor(options) { this.visible = Boolean(options.show); this.contentProtection = null; this.webContents = { on: () => {}, setWindowOpenHandler: () => {}, getURL: () => 'file:///region-picker' }; }
    isDestroyed() { return false; }
    loadFile() { return Promise.resolve(); }
    on() {}
    setContentProtection(enabled) { this.contentProtection = enabled; }
    show() { this.visible = true; }
    hide() { this.visible = false; }
    focus() {}
  }
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    platform: 'win32',
    electron: { BrowserWindow: FakeWindow },
    screen: { getPrimaryDisplay: () => ({ bounds: { x: 0, y: 0, width: 1280, height: 720 } }) },
    shellSettingsStore: { read: () => ({ sharedStealth: true, minimizeToTray: true }), write: (settings) => settings },
  });
  try {
    deps.createWindows();
    assert.equal((await deps.router.dispatch('capture.pick-ocr-region', {}, { source: 'renderer', windowId: 1 })).started, true);
    assert.equal(deps.windows.regionPicker.contentProtection, true);
    assert.equal(deps.getShellStatus().sharedStealthApplied, true);
    assert.equal(deps.setSharedStealth(false).ok, true);
    assert.equal(deps.windows.regionPicker.contentProtection, false);
  } finally {
    deps.shutdown();
  }
});

test('desktop tray exposes safe recovery and privacy actions', () => {
  let menuTemplate;
  let quitRequested = false;
  class FakeTray {
    constructor(icon) { this.icon = icon; }
    setToolTip(value) { this.tooltip = value; }
    setContextMenu(menu) { this.menu = menu; }
    on(name, handler) { this.handler = handler; this.eventName = name; }
    destroy() { this.destroyed = true; }
  }
  const electron = {
    Tray: FakeTray,
    nativeImage: { createFromDataURL: () => ({ isEmpty: () => false }) },
    Menu: { buildFromTemplate: (template) => { menuTemplate = template; return { template }; } },
  };
  const main = require('../apps/desktop/main/index.cjs');
  const deps = main.createAppDependencies({ platform: 'win32' });
  try {
    const state = main.createDesktopTray(electron, deps, () => { quitRequested = true; });
    assert.equal(state.tray.tooltip, 'InterviewCoder Local Rebuild');
    assert.equal(menuTemplate.some((item) => item.label === 'Hide from screen sharing'), true);
    assert.equal(menuTemplate.some((item) => item.label === 'Overlay click-through'), true);
    menuTemplate.find((item) => item.label === 'Quit InterviewCoder').click();
    assert.equal(quitRequested, true);
  } finally {
    deps.shutdown();
  }
});

test('main automatically detects interview question category before coaching', async (t) => {
  const events = [];
  const transcription = {
    start(options) { this.emit = options.emit; },
    pause() {},
    resume() {},
    stop() {},
  };
  const deps = require('../apps/desktop/main/index.cjs').createAppDependencies({
    transcription,
    suggestions: { suggest: (text, context) => ({ text: `coach:${text}`, category: context.detection.category }) },
    clock: () => 10,
  });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };
  t.after(() => deps.shutdown());
  await deps.router.dispatch('session.start', { title: 'Question detection' }, { source: 'renderer', windowId: 1 });
  transcription.emit({ type: 'transcript.final', text: 'Tell me about a difficult project you led.', timestamp: 11 });
  await deps.router.dispatch('session.stop', {}, { source: 'renderer', windowId: 1 });
  const detected = events.find((event) => event.type === 'interview.question-detected');
  assert.equal(detected.category, 'behavioral');
  assert.equal(detected.label, '行为题');
  assert.equal(events.find((event) => event.type === 'suggestion').category, 'behavioral');
});

test('main wires audio lifecycle and chunks into transcription idempotently', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const events = [];
  const audioCalls = [];
  const audio = {
    start(options) { audioCalls.push('start'); this.options = options; },
    pause() { audioCalls.push('pause'); },
    resume() { audioCalls.push('resume'); },
    stop() { audioCalls.push('stop'); },
  };
  const transcription = {
    start() {},
    pause() {},
    resume() {},
    stop() {},
    pushAudio(chunk) { events.push({ type: 'chunk', chunk }); return true; },
  };
  const deps = createAppDependencies({ audio, transcription, suggestions: { suggest: () => ({ text: 'suggestion' }) } });
  deps.windows.dashboard = { isDestroyed: () => false, webContents: { send: (_channel, event) => events.push(event) } };

  await deps.router.dispatch('session.start', { title: 'Audio test' }, { source: 'renderer', windowId: 1 });
  audio.options.onEvent({ type: 'audio.started', source: 'fake' });
  audio.options.onEvent({ type: 'audio.chunk', data: Buffer.from([99]) });
  audio.options.onChunk(Buffer.from([1, 2]), { source: 'fake' });
  assert.deepEqual(events.filter((event) => event?.type?.startsWith('audio.') && event.type !== 'audio.status').map((event) => event.type), ['audio.started']);
  assert.deepEqual(events.find((event) => event?.type === 'chunk').chunk, Buffer.from([1, 2]));

  await deps.router.dispatch('session.pause', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.pause', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.resume', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.resume', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.stop', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.stop', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(audioCalls, ['start', 'pause', 'resume', 'stop']);
});

test('main blocks will-redirect navigation', () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  let blocked = false;
  const electron = { BrowserWindow: class { constructor() { this.webContents = { on: (name, fn) => { if (name === 'will-redirect') fn({ preventDefault: () => { blocked = true; } }); }, setWindowOpenHandler: () => {} }; } loadFile() { return Promise.resolve(); } on() {} } };
  createAppDependencies({ electron }).createWindow('dashboard');
  assert.equal(blocked, true);
});

test('main enters offline mode when local API startup fails', async () => {
  const { runElectronApp } = require('../apps/desktop/main/index.cjs');
  let ready;
  const electron = {
    app: {
      whenReady: () => new Promise((resolve) => { ready = resolve; }),
      on: () => {},
      getPath: () => '/tmp',
      getVersion: () => '0.1.0',
      quit: () => {},
    },
    ipcMain: { handle: () => {} },
    screen: {},
    desktopCapturer: {},
    BrowserWindow: class {
      constructor() { this.webContents = { on: () => {}, setWindowOpenHandler: () => {} }; }
      loadFile() { return Promise.resolve(); }
      on() {}
    },
  };
  const localApi = {
    start: async () => { throw new Error('port unavailable'); },
    stop: async () => {},
    address: () => ({ host: '127.0.0.1', port: 0 }),
  };
  const deps = runElectronApp({ ...electron, __localApi: localApi });
  ready();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(deps.offline, true);
  await assert.doesNotReject(() => deps.auth.login('local-dev@example.com', 'local-dev-password'));
  deps.session.start({ title: 'Offline interview' });
  assert.equal(deps.session.getSnapshot().state, 'active');
  deps.transcription.stop();
});

test('local API authentication errors do not trigger offline fallback', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const localApi = {
    start: async () => {},
    stop: async () => {},
    address: () => ({ host: '127.0.0.1', port: 43123 }),
  };
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: false,
    status: 401,
    json: async () => ({ error: { message: 'Invalid credentials' } }),
  });
  try {
    const deps = createAppDependencies({ localApi, clock: () => 1 });
    await assert.rejects(() => deps.auth.login('local-dev@example.com', 'wrong'), /Invalid credentials/);
    assert.equal(deps.offline, false);
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test('local API startup is shared and can restart after stop', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  let starts = 0;
  let stops = 0;
  const localApi = {
    start: async () => { starts += 1; await new Promise((resolve) => setTimeout(resolve, 5)); },
    stop: async () => { stops += 1; },
    address: () => ({ host: '127.0.0.1', port: 43123 }),
  };
  const deps = createAppDependencies({ localApi, clock: () => 1 });
  await Promise.all([deps.ensureApiStarted(), deps.ensureApiStarted()]);
  assert.equal(starts, 1);
  await deps.stopApi();
  assert.equal(stops, 1);
  await deps.ensureApiStarted();
  assert.equal(starts, 2);
});

test('main persists session lifecycle and provider events through the session API', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const persisted = [];
  const provider = { start(options) { this.emit = options.emit; }, pause() {}, resume() {}, stop() {} };
  const deps = createAppDependencies({
    auth: { getSession: () => ({ accessToken: 'access-1' }) },
    sessionApi: {
      create: async (_token, metadata) => { persisted.push({ type: 'session.created', metadata }); return { id: 'api-session-1' }; },
      append: async (_token, _id, event) => { persisted.push(event); },
    },
    transcription: provider,
    suggestions: { suggest: (text) => ({ text: `suggest:${text}` }) },
    idFactory: () => 'session-1',
    clock: () => 10,
  });
  await deps.router.dispatch('session.start', { title: 'Persisted interview' }, { source: 'renderer', windowId: 1 });
  provider.emit({ type: 'transcript.partial', text: 'partial answer', timestamp: 10.5 });
  provider.emit({ type: 'transcript.final', text: 'answer', timestamp: 11 });
  await deps.router.dispatch('session.pause', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.resume', {}, { source: 'renderer', windowId: 1 });
  await deps.router.dispatch('session.stop', {}, { source: 'renderer', windowId: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(persisted[0].type, 'session.created');
  assert.equal(persisted.some((event) => event.type === 'transcript.partial'), false);
  assert.deepEqual(persisted.slice(1).map((event) => event.type), [
    'audio.started', 'capture.started', 'transcript.final', 'interview.question-detected', 'suggestion', 'audio.paused', 'session.paused', 'audio.resumed', 'session.resumed', 'audio.stopped', 'session.stopped', 'capture.stopped',
  ]);
});

test('main exposes persisted session history through IPC', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const deps = createAppDependencies({
    auth: { getSession: () => ({ accessToken: 'access-1' }) },
    sessionApi: { list: async (token) => [{ id: 'saved-1', token }] },
  });
  const result = await deps.router.dispatch('session.list', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(result, [{ id: 'saved-1', token: 'access-1' }]);
});

test('main exposes session deletion through IPC', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  let deleted;
  const deps = createAppDependencies({
    auth: { getSession: () => ({ accessToken: 'access-1' }) },
    sessionApi: { delete: async (token, id) => { deleted = { token, id }; return { ok: true }; } },
  });
  const result = await deps.router.dispatch('session.delete', { id: 'saved-1' }, { source: 'renderer', windowId: 1 });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(deleted, { token: 'access-1', id: 'saved-1' });
});

test('main exposes a sanitized session backup through IPC', async () => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const backup = { format: 'coding-help-session-backup', schemaVersion: 1, product: 'interviewcoder-local-rebuild', exportedAt: '2026-11-15T00:00:00.000Z', sessions: [] };
  const deps = createAppDependencies({
    auth: { getSession: () => ({ accessToken: 'access-1' }) },
    sessionApi: { backup: async (token) => ({ ...backup, token }) },
  });
  const result = await deps.router.dispatch('session.export', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(result, backup);
});

test('main imports a validated session backup through the desktop file picker', async (t) => {
  const { createAppDependencies } = require('../apps/desktop/main/index.cjs');
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-backup-'));
  const file = path.join(directory, 'backup.json');
  const backup = { format: 'coding-help-session-backup', schemaVersion: 1, product: 'interviewcoder-local-rebuild', exportedAt: '2026-11-15T00:00:00.000Z', sessions: [{ id: 'restored-1', events: [] }] };
  fs.writeFileSync(file, JSON.stringify(backup));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  let restored;
  const deps = createAppDependencies({
    electron: { dialog: { showOpenDialog: async () => ({ canceled: false, filePaths: [file] }) } },
    auth: { getSession: () => ({ accessToken: 'access-1' }) },
    sessionApi: { restore: async (token, document) => { restored = { token, document }; return { imported: 1 }; } },
  });
  t.after(() => deps.shutdown());
  const result = await deps.router.dispatch('session.import', {}, { source: 'renderer', windowId: 1 });
  assert.deepEqual(result, { ok: true, imported: 1 });
  assert.deepEqual(restored, { token: 'access-1', document: backup });
});
