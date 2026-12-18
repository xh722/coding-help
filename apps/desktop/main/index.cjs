'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { randomUUID } = require('node:crypto');
const { createAuthService } = require('../../../packages/core/auth.cjs');
const { createJsonStore } = require('../../../packages/core/storage.cjs');
const { createKnowledgeStore, MAX_DOCUMENT_CHARS } = require('../../../packages/core/knowledge.cjs');
const { createSessionMachine } = require('../../../packages/core/session.cjs');
const { createIpcRouter } = require('../../../packages/core/ipc.cjs');
const { createCaptureProvider } = require('../../../packages/providers/capture.cjs');
const { createAudioCaptureProvider, readWavFile, validateWavCapture } = require('../../../packages/providers/audio.cjs');
const { createMicrophoneProvider } = require('../../../packages/providers/microphone.cjs');
const { createLocalHttpTranscriptionProvider } = require('../../../packages/providers/transcription-http.cjs');
const { createRemoteHttpTranscriptionProvider } = require('../../../packages/providers/remote-transcription-http.cjs');
const { createAsrSupervisor, parseAsrCommand, prepareAsrCommand } = require('../../../packages/providers/asr-supervisor.cjs');
const { createSystemAudioCapabilityProvider, createSystemAudioProvider } = require('../../../packages/providers/system-audio.cjs');
const { createScreenOcrProvider } = require('../../../packages/providers/screen-ocr.cjs');
const { installMediaPermissions } = require('./media-permissions.cjs');
const { createLocalTranscriptionProvider } = require('../../../packages/providers/transcription.cjs');
const { createSuggestionProvider } = require('../../../packages/providers/suggestions.cjs');
const { createHttpInterviewAssistant } = require('../../../packages/providers/interview-assistant-http.cjs');
const { createCodingAssistantProvider } = require('../../../packages/providers/coding-assistant.cjs');
const { createHttpCodingAssistant } = require('../../../packages/providers/coding-assistant-http.cjs');
const { createModelProvider, resolveModelEndpoint } = require('../../../packages/providers/model-provider.cjs');
const { createModelSettingsStore, normalizeModelSettings, publicModelSettings } = require('../../../packages/core/model-settings.cjs');
const { createLocalApi } = require('../../../services/local-api/server.cjs');
const { parseBackupDocument } = require('../../../packages/core/backup.cjs');
const { buildReport: buildCapabilityReport } = require('../../../tools/local-capability-preflight.cjs');
const { inspectEnvironment: inspectOcrEnvironment } = require('../../../tools/screen-ocr-preflight.cjs');
const { runVerification: verifyOcr } = require('../../../tools/screen-ocr-verify.cjs');
const { buildAsrDiagnostics } = require('../../../packages/core/asr-diagnostics.cjs');
const { DEFAULT_MAX_PDF_BYTES, extractPdfText } = require('../../../packages/core/pdf-text.cjs');

const DEFAULT_VERSION = '0.1.0';
function bundledScreenOcrOptions(options = {}) {
  const executable = options.screenOcrExecutable;
  const tessdataDir = options.screenOcrTessdataDir;
  if (executable || tessdataDir) return { ...(executable ? { executable } : {}), ...(tessdataDir ? { tessdataDir } : {}) };
  if (process.platform !== 'win32' || !process.resourcesPath) return {};
  const runtimeRoot = path.join(process.resourcesPath, 'tesseract');
  const bundledExecutable = path.join(runtimeRoot, 'tesseract.exe');
  const bundledTessdata = path.join(runtimeRoot, 'tessdata');
  if (!fs.existsSync(bundledExecutable) || !fs.existsSync(bundledTessdata)) return {};
  return { executable: bundledExecutable, tessdataDir: bundledTessdata };
}
function memoryStore() { let value = null; return { read: () => value, write: (next) => { value = structuredClone(next); }, clear: () => { value = null; } }; }
function createDefaultAuthTransport({ clock }) {
  const refreshTokens = new Set();
  function issue() { const accessToken = randomUUID(); const refreshToken = randomUUID(); refreshTokens.add(refreshToken); return { user: { id: 'local-dev', email: 'local-dev@example.com', displayName: 'Local Developer' }, accessToken, refreshToken, expiresAt: clock() + 3600000 }; }
  return { async login(email, password) { if (email !== 'local-dev@example.com' || password !== 'local-dev-password') throw new Error('Invalid credentials'); return issue(); }, async refresh(token) { if (!refreshTokens.delete(token)) throw new Error('Invalid refresh token'); return issue(); } };
}
function createLocalApiAuthTransport({ localApi, ensureStarted, fallback, onUnavailable }) {
  async function request(pathname, body, fallbackMethod) {
    let address;
    try {
      address = await ensureStarted();
    } catch (error) {
      onUnavailable?.(error);
      return fallback[fallbackMethod](...Object.values(body));
    }
    let response;
    try {
      response = await fetch(`http://${address.host}:${address.port}${pathname}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    } catch (error) {
      onUnavailable?.(error);
      return fallback[fallbackMethod](...Object.values(body));
    }
    const value = response.status === 204 ? null : await response.json();
    if (!response.ok) throw new Error(value?.error?.message || 'Authentication failed');
    return value;
  }
  return { login: (email, password) => request('/auth/login', { email, password }, 'login'), refresh: (refreshToken) => request('/auth/refresh', { refreshToken }, 'refresh') };
}

function createLocalSessionApiTransport({ ensureStarted }) {
  async function request(method, pathname, token, body) {
    const address = await ensureStarted();
    const options = { method, headers: { authorization: `Bearer ${token}` } };
    if (body !== undefined) { options.headers['content-type'] = 'application/json'; options.body = JSON.stringify(body); }
    const response = await fetch(`http://${address.host}:${address.port}${pathname}`, options);
    const value = response.status === 204 ? null : await response.json();
    if (!response.ok) throw Object.assign(new Error(value?.error?.message || 'Session API request failed'), { code: value?.error?.code });
    return value;
  }
  return {
    create: (token, metadata) => request('POST', '/sessions', token, metadata),
    append: (token, id, event) => request('POST', `/sessions/${encodeURIComponent(id)}/events`, token, event),
    list: (token) => request('GET', '/sessions', token),
    delete: (token, id) => request('DELETE', `/sessions/${encodeURIComponent(id)}`, token),
    backup: (token) => request('GET', '/backup', token),
    restore: (token, backup) => request('POST', '/backup', token, backup),
  };
}

function createAppDependencies(options = {}) {
  const clock = options.clock || (() => Date.now());
  const store = options.store || (options.storePath ? createJsonStore(options.storePath) : memoryStore());
  const knowledge = options.knowledgeStore || createKnowledgeStore(options.knowledgePath || null, {
    clock,
    fs: options.knowledgeFs || fs,
    idFactory: options.knowledgeIdFactory || randomUUID,
  });
  const localApi = options.localApi || createLocalApi({ host: '127.0.0.1', port: 0, clock, storagePath: options.sessionStorePath });
  let apiStarted = false;
  let apiStartPromise = null;
  let offline = false;
  async function ensureApiStarted() {
    if (apiStarted) return localApi.address();
    if (!apiStartPromise) {
      apiStartPromise = (async () => {
        await localApi.start();
        apiStarted = true;
        return localApi.address();
      })();
    }
    const pending = apiStartPromise;
    try { return await pending; } finally { if (apiStartPromise === pending) apiStartPromise = null; }
  }
  async function stopApi() {
    if (apiStartPromise) { try { await apiStartPromise; } catch {} }
    if (!apiStarted) return;
    await localApi.stop();
    apiStarted = false;
  }
  const fallbackAuth = createDefaultAuthTransport({ clock });
  const authTransport = options.authTransport || createLocalApiAuthTransport({ localApi, ensureStarted: ensureApiStarted, fallback: fallbackAuth, onUnavailable: () => { offline = true; } });
  const auth = options.auth || createAuthService({ transport: authTransport, store, clock });
  const sessionApi = options.sessionApi || createLocalSessionApiTransport({ ensureStarted: ensureApiStarted });
  let apiSessionId = null;
  let persistenceQueue = Promise.resolve();
  function persistEvent(event) {
    if (event?.type === 'transcript.partial') return;
    const token = auth.getSession?.()?.accessToken;
    if (!apiSessionId || !token || typeof sessionApi.append !== 'function') return;
    const id = apiSessionId;
    const copy = structuredClone(event);
    persistenceQueue = persistenceQueue.then(() => sessionApi.append(token, id, copy)).catch(() => {
      broadcast({ type: 'session.persistence-error', message: 'Session history could not be saved.' });
    });
  }
  function knowledgeContext(text) {
    try { return knowledge.buildContext(String(text || '')).text || ''; } catch { return ''; }
  }
  function knowledgeSnapshot() {
    return { ok: true, documents: knowledge.listDocuments(), settings: knowledge.getSettings() };
  }
  async function importKnowledgeDocument() {
    if (!electron?.dialog?.showOpenDialog) return { ok: false, error: { code: 'DIALOG_UNAVAILABLE', message: 'File selection requires the desktop app.' } };
    let selection;
    try {
      selection = await electron.dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'Knowledge documents', extensions: ['md', 'markdown', 'txt', 'json', 'pdf'] }],
      });
    } catch { return { ok: false, error: { code: 'KNOWLEDGE_IMPORT_FAILED', message: 'Knowledge document could not be selected.' } }; }
    if (selection?.canceled || !selection?.filePaths?.[0]) return { ...knowledgeSnapshot(), canceled: true };
    const selectedPath = selection.filePaths[0];
    try {
      const stats = fs.statSync(selectedPath);
      const extension = path.extname(selectedPath).toLowerCase();
      const maxBytes = extension === '.pdf' ? DEFAULT_MAX_PDF_BYTES : MAX_DOCUMENT_CHARS * 4;
      if (!stats.isFile() || stats.size > maxBytes) throw new Error('too large');
      const source = fs.readFileSync(selectedPath);
      const text = extension === '.pdf' ? extractPdfText(source, { maxTextChars: MAX_DOCUMENT_CHARS }) : source.toString('utf8');
      knowledge.importDocument({ sourceName: path.basename(selectedPath), text });
      return knowledgeSnapshot();
    } catch (error) {
      const rawMessage = String(error?.message || '');
      const code = /too large/i.test(rawMessage) ? 'KNOWLEDGE_DOCUMENT_TOO_LARGE' : /encrypted/i.test(rawMessage) ? 'KNOWLEDGE_PDF_ENCRYPTED' : /extractable text/i.test(rawMessage) ? 'KNOWLEDGE_PDF_NO_TEXT' : 'KNOWLEDGE_IMPORT_FAILED';
      const message = code === 'KNOWLEDGE_DOCUMENT_TOO_LARGE' ? 'Knowledge document is too large.' : code === 'KNOWLEDGE_PDF_ENCRYPTED' ? 'Encrypted PDF documents are not supported.' : code === 'KNOWLEDGE_PDF_NO_TEXT' ? 'This PDF does not contain selectable text.' : 'Knowledge document could not be imported.';
      return { ok: false, error: { code, message } };
    }
  }
  async function createPersistedSession(metadata) {
    const token = auth.getSession?.()?.accessToken;
    if (!token || typeof sessionApi.create !== 'function') return;
    try { apiSessionId = (await sessionApi.create(token, metadata))?.id || null; } catch { apiSessionId = null; }
  }
  const session = options.session || createSessionMachine({ idFactory: options.idFactory || randomUUID, clock });
  let transcriptionConfigError = null;
  const configuredEndpoint = options.transcriptionEndpoint ?? process.env.CODING_HELP_TRANSCRIPTION_URL;
  let asrSupervisor = options.asrSupervisor || null;
  const rawAsrCommand = options.asrCommand || parseAsrCommand(process.env.CODING_HELP_ASR_COMMAND);
  const configuredAsrCommand = prepareAsrCommand(rawAsrCommand, {
    noVadFilter: options.asrNoVadFilter ?? process.env.CODING_HELP_ASR_NO_VAD_FILTER === '1',
    repositoryRoot: options.asrRepositoryRoot || path.resolve(__dirname, '../../..'),
    serverPath: options.asrServerPath || path.resolve(__dirname, '../../../services/local-asr/faster_whisper_server.py'),
  });
  const asrDiagnosticsOptions = {
    endpoint: configuredEndpoint,
    command: configuredAsrCommand,
    modelPath: options.whisperModel ?? process.env.WHISPER_MODEL,
  };
  const getAsrDiagnostics = () => buildAsrDiagnostics(asrDiagnosticsOptions);
  if (!asrSupervisor && configuredEndpoint && configuredAsrCommand) {
    try {
      asrSupervisor = createAsrSupervisor({ endpoint: configuredEndpoint, command: configuredAsrCommand, fetchImpl: options.asrHealthFetch || options.transcriptionFetch || globalThis.fetch, startupTimeoutMs: options.asrStartupTimeoutMs, healthIntervalMs: options.asrHealthIntervalMs, terminateTimeoutMs: options.asrTerminateTimeoutMs, maxRetries: options.asrMaxRetries });
    } catch {
      transcriptionConfigError = { code: 'TRANSCRIPTION_CONFIGURATION', message: 'The local transcription service configuration is invalid; demo transcription remains active.' };
    }
  }
  let transcription = options.transcription || createLocalTranscriptionProvider({ clock: options.timer || globalThis, mode: 'audio' });
  let selectedAudio = { source: 'deterministic', label: 'Demo PCM (no microphone)' };
  function makeAudio() {
    if (options.audio) return options.audio;
    if (selectedAudio.source === 'microphone') return createMicrophoneProvider({ sendControl: sendMicrophoneControl, clock: options.timer || globalThis });
    if (selectedAudio.source === 'system') return createSystemAudioProvider({ sendControl: sendMicrophoneControl, clock: options.timer || globalThis });
    if (selectedAudio.source === 'file') return createAudioCaptureProvider({ source: 'file', filePath: selectedAudio.path, clock: options.timer || globalThis });
    // Three seconds of generated silence. This is a pipeline demonstration, not recorded speech.
    return createAudioCaptureProvider({ clock: options.timer || globalThis, chunks: Array.from({ length: 150 }, () => Buffer.alloc(640)) });
  }
  let audio = makeAudio();
  let audioState = 'idle';
  let audioFailure = null;
  let startingSession = false;
  let selectingAudio = false;
  let stoppingSession = false;
  let lastProgressAt = 0;
  let operationQueue = Promise.resolve();
  const serialize = (operation) => {
    const next = operationQueue.then(operation);
    operationQueue = next.catch(() => {});
    return next;
  };
  const modelSettingsStore = options.modelSettingsStore || (options.settingsPath ? createModelSettingsStore(options.settingsPath) : null);
  let savedModelSettings = null;
  try { savedModelSettings = modelSettingsStore?.read?.() || null; } catch { savedModelSettings = null; }
  const explicitAssistant = options.assistant || null;
  const explicitSuggestions = options.suggestions || null;
  const explicitCoding = options.coding || options.codingAssistant || null;
  const environmentModelSettings = () => {
    const raw = {
      endpoint: options.codingAssistantEndpoint ?? options.assistantEndpoint ?? process.env.CODING_HELP_CODING_URL ?? process.env.CODING_HELP_ASSISTANT_URL,
      apiKey: options.codingAssistantApiKey ?? options.assistantApiKey ?? process.env.CODING_HELP_CODING_API_KEY ?? process.env.CODING_HELP_ASSISTANT_API_KEY,
      model: options.codingAssistantModel ?? options.assistantModel ?? process.env.CODING_HELP_CODING_MODEL ?? process.env.CODING_HELP_ASSISTANT_MODEL,
      protocol: options.modelProtocol ?? process.env.CODING_HELP_MODEL_PROTOCOL ?? 'auto',
    };
    if (typeof raw.endpoint !== 'string' || !raw.endpoint.trim()) return { endpoint: '', apiKey: '', model: '' };
    try { return normalizeModelSettings(raw); } catch { return { endpoint: '', apiKey: '', model: '', protocol: 'auto' }; }
  };
  const effectiveModelSettings = () => savedModelSettings || environmentModelSettings();
  let assistant = explicitAssistant;
  let assistantEndpoint = null;
  function rebuildAssistant() {
    if (explicitAssistant) { assistant = explicitAssistant; assistantEndpoint = null; return; }
    const settings = effectiveModelSettings();
    assistantEndpoint = settings.endpoint || null;
    if (!assistantEndpoint) { assistant = null; return; }
    try {
      assistant = createHttpInterviewAssistant({ endpoint: assistantEndpoint, apiKey: settings.apiKey, model: settings.model, protocol: settings.protocol, fetchImpl: options.assistantFetch || globalThis.fetch });
    } catch { assistant = null; }
  }
  rebuildAssistant();
  let suggestions = explicitSuggestions || createSuggestionProvider({ remote: assistant });
  function rebuildSuggestions() {
    suggestions = explicitSuggestions || createSuggestionProvider({ remote: assistant });
  }
  let suggestionQueue = Promise.resolve();
  let suggestionAbortController = null;
  let suggestionRequest = null;
  const assistantDiagnostics = () => ({ mode: assistant ? 'remote' : 'local', endpointConfigured: Boolean(assistantEndpoint), modelConfigured: Boolean(effectiveModelSettings().model) });
  let codingRemote = null;
  let codingAssistantEndpoint = null;
  let coding = explicitCoding;
  function rebuildCoding() {
    if (explicitCoding) { coding = explicitCoding; codingRemote = null; codingAssistantEndpoint = null; return; }
    const settings = effectiveModelSettings();
    codingAssistantEndpoint = settings.endpoint || null;
    codingRemote = null;
    if (codingAssistantEndpoint) {
      try {
        codingRemote = createHttpCodingAssistant({ endpoint: codingAssistantEndpoint, apiKey: settings.apiKey, model: settings.model, protocol: settings.protocol, fetchImpl: options.codingAssistantFetch || globalThis.fetch });
      } catch { codingRemote = null; }
    }
    coding = codingRemote ? createCodingAssistantProvider({ remote: codingRemote }) : null;
  }
  rebuildCoding();
  const explicitTranscription = options.transcription || null;
  function rebuildTranscription() {
    if (explicitTranscription) { transcription = explicitTranscription; transcriptionConfigError = null; return; }
    transcriptionConfigError = null;
    if (configuredEndpoint) {
      try {
        transcription = createLocalHttpTranscriptionProvider({ endpoint: configuredEndpoint, fetchImpl: options.transcriptionFetch || globalThis.fetch, clock: options.timer || globalThis });
        return;
      } catch {
        transcriptionConfigError = { code: 'TRANSCRIPTION_CONFIGURATION', message: 'The local transcription endpoint is invalid; demo transcription remains active.' };
      }
    } else {
      const settings = effectiveModelSettings();
      let remoteTranscriptionProtocol = null;
      try { remoteTranscriptionProtocol = settings.endpoint ? resolveModelEndpoint(new URL(settings.endpoint), settings.protocol).protocol : null; } catch { remoteTranscriptionProtocol = null; }
      const remoteTranscriptionSupported = remoteTranscriptionProtocol === 'openai-chat';
      if (settings.endpoint && remoteTranscriptionSupported) {
        try {
          transcription = createRemoteHttpTranscriptionProvider({ endpoint: settings.endpoint, apiKey: settings.apiKey, model: settings.model, fetchImpl: options.transcriptionFetch || globalThis.fetch, clock: options.timer || globalThis });
          return;
        } catch {
          transcriptionConfigError = { code: 'TRANSCRIPTION_CONFIGURATION', message: 'The model API cannot be used for remote transcription; demo transcription remains active.' };
        }
      } else if (settings.endpoint) {
        transcriptionConfigError = { code: 'TRANSCRIPTION_CONFIGURATION', message: 'This model protocol does not support remote audio transcription; demo transcription remains active.' };
      }
    }
    transcription = createLocalTranscriptionProvider({ clock: options.timer || globalThis, mode: 'audio' });
  }
  rebuildTranscription();
  function rebuildModelProviders() { rebuildAssistant(); rebuildSuggestions(); rebuildCoding(); rebuildTranscription(); }
  let codingQueue = Promise.resolve();
  let codingAbortController = null;
  const localCoding = createCodingAssistantProvider();
  const codingAssistantDiagnostics = () => ({ mode: codingRemote ? 'remote' : coding ? 'custom' : 'unconfigured', endpointConfigured: Boolean(codingAssistantEndpoint), modelConfigured: Boolean(effectiveModelSettings().model) });
  const transcriptionDiagnostics = () => ({ mode: transcription.getMode?.() || 'demo', endpointConfigured: Boolean(transcription.getEndpoint?.()), remote: transcription.getMode?.() === 'remote-http' });
  const ocrOptions = bundledScreenOcrOptions(options);
  const capabilityProbe = options.capabilityProbe || ((request = {}) => buildCapabilityReport({
    deep: request.deep === true,
    ocrProbe: () => inspectOcrEnvironment(ocrOptions),
    ocrVerify: () => verifyOcr({ recognizer: createScreenOcrProvider(ocrOptions).recognize }),
  }));
  const electron = options.electron || null;
  const desktopCapturer = options.desktopCapturer || electron?.desktopCapturer;
  const systemAudio = options.systemAudio || createSystemAudioCapabilityProvider({ platform: process.platform, desktopCapturer });
  const screenOcr = options.screenOcr || createScreenOcrProvider(bundledScreenOcrOptions(options));
  const screen = options.screen || electron?.screen;
  const windows = { dashboard: null, overlay: null };
  const dashboardUrl = pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
  function sendMicrophoneControl(event) {
    const win = windows.dashboard;
    if (!win || win.isDestroyed?.() || win.webContents.getURL() !== dashboardUrl) throw new Error('Dashboard unavailable');
    win.webContents.send('local-rebuild:event', event);
  }
  function registerMediaPermissions() {
    installMediaPermissions({ session: electron?.session?.defaultSession, getDashboard: () => windows.dashboard, dashboardUrl,
      isExpected: (kind) => (kind === 'system' ? selectedAudio.source === 'system' : selectedAudio.source === 'microphone') && audio.permissionExpected?.() === true });
  }
  function broadcast(event) {
    for (const window of Object.values(windows)) {
      if (window && !window.isDestroyed?.() && window.webContents?.send) window.webContents.send('local-rebuild:event', event);
    }
  }
  function publishSuggestion(result, sourceEvent) {
    if (!result?.text) return;
    if (result.fallback) {
      broadcast({
        type: 'suggestion.fallback',
        code: typeof result.fallbackCode === 'string' ? result.fallbackCode : 'MODEL_UNAVAILABLE',
        message: 'Model unavailable; local coaching used.',
        ...(sourceEvent.manual ? { source: 'manual' } : {}),
      });
    }
    emit({ type: 'suggestion', ...result, timestamp: sourceEvent.timestamp || clock(), ...(sourceEvent.demo ? { demo: true } : {}), ...(sourceEvent.manual ? { manual: true } : {}) });
  }
  function requestSuggestion(text, context = {}, sourceEvent = {}) {
    const canStream = typeof suggestions.suggestStream === 'function';
    if (canStream) suggestionAbortController?.abort();
    const controller = canStream ? new AbortController() : null;
    const request = { controller, sourceEvent };
    suggestionAbortController = controller;
    suggestionRequest = request;
    const selectedKnowledge = knowledgeContext(text);
    const suggestionContext = { ...context, ...(selectedKnowledge ? { knowledgeContext: selectedKnowledge } : {}) };
    broadcast({ type: 'suggestion.started', timestamp: sourceEvent.timestamp || clock(), ...(sourceEvent.manual ? { source: 'manual' } : {}) });
    const result = canStream
      ? suggestions.suggestStream(text, suggestionContext, {
        signal: controller.signal,
        onDelta: (value) => broadcast({ type: 'suggestion.delta', text: String(value || ''), timestamp: clock() }),
      })
      : suggestions.suggest(text, suggestionContext);
    if (result?.then) {
      const run = suggestionQueue.then(() => result).then((suggestion) => {
        if (!controller?.signal.aborted) publishSuggestion(suggestion, sourceEvent);
      }).catch(() => {
        if (!controller?.signal.aborted) {
          broadcast({ type: 'suggestion.failed', code: 'SUGGESTION_UNAVAILABLE', message: 'Coaching suggestion unavailable.', ...(sourceEvent.manual ? { source: 'manual' } : {}) });
        }
      }).finally(() => {
        if (suggestionAbortController === controller) suggestionAbortController = null;
        if (suggestionRequest === request) suggestionRequest = null;
      });
      suggestionQueue = run.catch(() => {});
      return run;
    }
    if (!controller?.signal.aborted) publishSuggestion(result, sourceEvent);
    if (suggestionAbortController === controller) suggestionAbortController = null;
    if (suggestionRequest === request) suggestionRequest = null;
    return result;
  }
  const emit = (event) => {
    broadcast(event); persistEvent(event);
    if (event?.type === 'transcript.final') {
      requestSuggestion(event.text, { language: event.language, timestamp: event.timestamp }, event);
    }
  };
  const audioMessages = {
    PERMISSION_DENIED: 'Audio access was denied. Allow microphone access in system settings and try again.',
    DEVICE_NOT_FOUND: 'The selected microphone is unavailable. Choose another device.',
    DEVICE_LOST: 'The microphone was disconnected. Select a device and start again.',
    MICROPHONE_UNAVAILABLE: 'The microphone could not start. Check device access and try again.',
    MICROPHONE_BACKPRESSURE: 'Audio processing could not keep up. Stop other busy tasks and try again.',
    MICROPHONE_TIMEOUT: 'Microphone access timed out. Check system permissions and start again.',
    DISPLAY_NOT_FOUND: 'No desktop audio source was selected. Choose a display and try again.',
    SYSTEM_AUDIO_UNAVAILABLE: 'System audio could not start. Check display capture and system audio permissions.',
    SYSTEM_AUDIO_BACKPRESSURE: 'System audio processing could not keep up. Stop other busy tasks and try again.',
    FILE_NOT_FOUND: 'The selected audio file is no longer available.',
    FILE_READ_ERROR: 'The audio file could not be read.',
    MALFORMED_WAV: 'The selected file is not a valid PCM WAV file.',
    UNSUPPORTED_FORMAT: 'Choose an integer PCM WAV file (8, 16, 24 or 32 bit).',
    UNSUPPORTED_SOURCE: 'This audio source is not available.',
    AUDIO_TOO_LARGE: 'Audio input exceeds the supported size limit.',
    AUDIO_TOO_LONG: 'This audio file is too long. Split it into shorter clips (about 21 minutes each).',
    INVALID_CONFIGURATION: 'Audio configuration is invalid.',
    INVALID_CHUNK: 'Audio data is not aligned to sample frames.',
    AUDIO_CONSUMER_ERROR: 'The audio consumer could not process the input.',
    AUDIO_ERROR: 'Audio input failed.',
  };
  const audioBusy = () => startingSession || ['active', 'paused'].includes(session.getSnapshot().state);
  const audioStatus = () => ({
    source: selectedAudio.source, label: selectedAudio.label, state: audioState,
    sampleRate: selectedAudio.sampleRate || 16000, channels: selectedAudio.channels || 1,
    bitsPerSample: selectedAudio.bitsPerSample || 16,
    transcriptionMode: transcription.getMode?.() || 'demo',
    ...(transcription.getAudioStats?.() || { bytes: 0, chunks: 0 }),
    ...(asrSupervisor?.getStatus ? { asrService: asrSupervisor.getStatus() } : {}),
  });
  function handleAudioEvent(event) {
    if (!['audio.requesting', 'audio.started', 'audio.paused', 'audio.resumed', 'audio.stopped', 'audio.error'].includes(event?.type)) return;
    const safe = { type: event.type, source: selectedAudio.source, timestamp: clock() };
    for (const key of ['sampleRate', 'channels', 'bitsPerSample']) {
      if (Number.isFinite(event[key]) && event[key] > 0) { safe[key] = event[key]; if (['microphone', 'system'].includes(selectedAudio.source)) selectedAudio[key] = event[key]; }
    }
    if (['audio.started', 'audio.resumed'].includes(event.type) && transcription.setAudioFormat) {
      transcription.setAudioFormat({
        sampleRate: Number.isInteger(event.sampleRate) ? event.sampleRate : (selectedAudio.sampleRate || 16000),
        channels: Number.isInteger(event.channels) ? event.channels : (selectedAudio.channels || 1),
        bitsPerSample: Number.isInteger(event.bitsPerSample) ? event.bitsPerSample : (selectedAudio.bitsPerSample || 16),
        format: event.format || (event.bitsPerSample === 8 ? 'pcm_u8' : `pcm_s${event.bitsPerSample || 16}le`),
      });
    }
    if (['pcm_u8', 'pcm_s16le', 'pcm_s24le', 'pcm_s32le'].includes(event.format)) safe.format = event.format;
    audioState = event.type.slice(6);
    if (event.type === 'audio.error') {
      safe.code = Object.hasOwn(audioMessages, event.code) ? event.code : 'AUDIO_ERROR';
      safe.message = audioMessages[safe.code];
      audioFailure = { code: safe.code, message: safe.message };
      transcription.stop(); audio.stop();
      if (['active', 'paused'].includes(session.getSnapshot().state)) session.stop();
      audioState = 'error'; emit(safe);
      emit({ type: 'session.error', ...audioFailure, timestamp: clock() });
      emit({ type: 'session.stopped', source: 'local', timestamp: clock() });
      return;
    }
    if (event.type === 'audio.stopped' && !stoppingSession && !audioFailure) transcription.finishAudio?.();
    emit(safe); broadcast({ type: 'audio.status', ...audioStatus() });
  }
  async function chooseAudioFile() {
    if (audioBusy() || selectingAudio) return { ok: false, error: { code: 'AUDIO_BUSY', message: 'Stop the session before changing its audio input.' } };
    if (!electron?.dialog?.showOpenDialog) return { ok: false, error: { code: 'DIALOG_UNAVAILABLE', message: 'File selection requires the desktop app.' } };
    selectingAudio = true;
    try {
      const result = await electron.dialog.showOpenDialog({ title: 'Choose a local PCM WAV file', properties: ['openFile'], filters: [{ name: 'PCM WAV audio', extensions: ['wav'] }] });
      if (result.canceled || !result.filePaths?.[0]) return { ...audioStatus(), canceled: true };
      if (audioBusy()) return { ok: false, error: { code: 'AUDIO_BUSY', message: 'Stop the session before changing its audio input.' } };
      const file = result.filePaths[0];
      const wav = readWavFile(file);
      validateWavCapture(wav);
      const { sampleRate, channels, bitsPerSample } = wav;
      selectedAudio = { source: 'file', label: path.basename(file), path: file, sampleRate, channels, bitsPerSample };
      audioState = 'idle'; return audioStatus();
    } catch (error) {
      const code = Object.hasOwn(audioMessages, error.code) ? error.code : 'FILE_READ_ERROR';
      return { ok: false, error: { code, message: audioMessages[code] } };
    } finally { selectingAudio = false; }
  }
  async function importSessionBackup() {
    if (audioBusy() || selectingAudio) return { ok: false, error: { code: 'SESSION_ACTIVE', message: 'Stop the session before importing a backup.' } };
    if (!electron?.dialog?.showOpenDialog) return { ok: false, error: { code: 'DIALOG_UNAVAILABLE', message: 'File selection requires the desktop app.' } };
    const token = auth.getSession?.()?.accessToken;
    if (!token || typeof sessionApi.restore !== 'function') return { ok: false, error: { code: 'AUTH_REQUIRED', message: 'Sign in required' } };
    try {
      const result = await electron.dialog.showOpenDialog({ title: 'Import a local session backup', properties: ['openFile'], filters: [{ name: 'JSON backup', extensions: ['json'] }] });
      if (result.canceled || !result.filePaths?.[0]) return { canceled: true };
      const parsed = parseBackupDocument(JSON.parse(fs.readFileSync(result.filePaths[0], 'utf8')));
      const imported = await sessionApi.restore(token, parsed);
      return { ok: true, imported: Number.isInteger(imported?.imported) ? imported.imported : 0 };
    } catch (error) {
      if (error?.code === 'BACKUP_CONFLICT') return { ok: false, error: { code: 'BACKUP_CONFLICT', message: 'A backup session already exists.' } };
      return { ok: false, error: { code: 'SESSION_IMPORT_FAILED', message: 'Unable to import session backup.' } };
    }
  }
  async function startSession(metadata) {
    if (selectingAudio) return { ok: false, error: { code: 'AUDIO_BUSY', message: 'Finish choosing the audio input first.' } };
    if (!['idle', 'stopped'].includes(session.getSnapshot().state)) return { ok: false, error: { code: 'INVALID_STATE', message: 'A session is already running.' } };
    startingSession = true; audioFailure = null;
    try {
      if (asrSupervisor) {
        try {
          await asrSupervisor.ensureReady();
        } catch {
          const error = { code: 'ASR_UNAVAILABLE', message: 'The local transcription service is unavailable.' };
          asrSupervisor.getStatus?.();
          emit({ type: 'transcription.error', ...error, timestamp: clock() });
          return { ok: false, error };
        }
      }
      session.start(metadata); await persistenceQueue;
      apiSessionId = null; await createPersistedSession(metadata);
      audio = makeAudio(); lastProgressAt = clock();
      transcription.start({ emit });
      if (transcriptionConfigError) emit({ type: 'transcription.config-error', ...transcriptionConfigError, timestamp: clock() });
      const started = audio.start({
        onEvent: handleAudioEvent,
        onChunk(chunk) {
          const accepted = transcription.pushAudio?.(chunk);
          if (accepted === false) throw new Error('Audio consumer rejected a chunk');
          if (clock() - lastProgressAt >= 200) { lastProgressAt = clock(); broadcast({ type: 'audio.status', ...audioStatus() }); }
        },
      });
      if (started === false && !audioFailure) handleAudioEvent({ type: 'audio.error' });
      if (audioFailure) return { ok: false, error: audioFailure };
      emit({ type: 'capture.started', source: 'local' });
      return session.getSnapshot();
    } catch (error) {
      handleAudioEvent({ type: 'audio.error', code: error.code });
      return { ok: false, error: audioFailure };
    } finally { startingSession = false; }
  }
  async function stopSession() {
    if (!['active', 'paused'].includes(session.getSnapshot().state)) { await persistenceQueue; return session.getSnapshot(); }
    stoppingSession = true;
    try {
      codingAbortController?.abort();
      suggestionAbortController?.abort();
      audio.stop();
      if (session.getSnapshot().state === 'paused') transcription.resume();
      await transcription.finishAudio?.(); transcription.stop();
      session.stop();
      emit({ type: 'session.stopped', source: 'local' }); emit({ type: 'capture.stopped', source: 'local' });
      await suggestionQueue; await persistenceQueue; return session.getSnapshot();
    } finally { stoppingSession = false; }
  }
  const capture = options.capture || createCaptureProvider({
    getDisplays: () => (typeof screen?.getAllDisplays === 'function' ? screen.getAllDisplays().map((display) => ({ id: String(display.id), bounds: { ...display.bounds } })) : []),
    screenshot: async (displayId) => {
      if (!desktopCapturer?.getSources) return { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: 'Screen capture is unavailable' } };
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 1920, height: 1080 } });
      const source = sources.find((item) => String(item.display_id || item.id) === String(displayId));
      if (!source) return { ok: false, error: { code: 'DISPLAY_NOT_FOUND', message: 'Display not found' } };
      const dataUrl = source.thumbnail?.toDataURL?.();
      return dataUrl ? { ok: true, displayId: String(displayId), dataUrl } : { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: 'Screen capture is unavailable' } };
    },
  });
  let screenOcrInFlight = false;
  const screenOcrMessages = {
    OCR_UNAVAILABLE: 'Local screen OCR is unavailable. Install Tesseract with Chinese and English language data.',
    OCR_TIMEOUT: 'Screen OCR timed out. Try again with a simpler screen.',
    OCR_INVALID_RESULT: 'Screen OCR returned invalid data.',
    CAPTURE_UNAVAILABLE: 'Screen capture is unavailable.',
    DISPLAY_NOT_FOUND: 'The primary display is unavailable.',
  };
  async function ocrPrimaryDisplay() {
    if (screenOcrInFlight) return { ok: false, error: { code: 'OCR_BUSY', message: 'Screen OCR is already running.' } };
    if (!desktopCapturer?.getSources || typeof screenOcr?.recognize !== 'function') {
      const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
      broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
      return result;
    }
    screenOcrInFlight = true;
    broadcast({ type: 'screen-ocr.started', display: 'primary', timestamp: clock() });
    try {
      const primary = screen?.getPrimaryDisplay?.() || capture.getDisplays()?.[0];
      const displayId = primary?.id === undefined || primary?.id === null ? null : String(primary.id);
      if (displayId === null) {
        const result = { ok: false, error: { code: 'DISPLAY_NOT_FOUND', message: screenOcrMessages.DISPLAY_NOT_FOUND } };
        broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
        return result;
      }
      const bounds = primary?.bounds || {};
      const width = Number.isFinite(bounds.width) && bounds.width > 0 ? Math.round(bounds.width) : 1920;
      const height = Number.isFinite(bounds.height) && bounds.height > 0 ? Math.round(bounds.height) : 1080;
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
      const source = sources.find((item) => String(item.display_id || item.id) === String(displayId));
      const png = source?.thumbnail?.toPNG?.();
      if (!png || png.length === 0) {
        const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
        broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
        return result;
      }
      const recognized = await screenOcr.recognize({ png });
      if (!recognized?.ok) {
        const code = screenOcrMessages[recognized?.code] ? recognized.code : 'OCR_UNAVAILABLE';
        const result = { ok: false, error: { code, message: screenOcrMessages[code] } };
        broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
        return result;
      }
      const result = { ok: true, text: recognized.text, language: recognized.language, chars: recognized.chars };
      broadcast({ type: 'screen-ocr.result', text: result.text, language: result.language, chars: result.chars, timestamp: clock() });
      const codingResult = coding ? await analyzeCodingText(result.text, result.language) : null;
      return coding ? { ...result, coding: codingResult } : result;
    } catch {
      const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
      broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
      return result;
    } finally {
      screenOcrInFlight = false;
    }
  }
  async function ocrDisplayRegion(region) {
    if (screenOcrInFlight) return { ok: false, error: { code: 'OCR_BUSY', message: 'Screen OCR is already running.' } };
    if (!desktopCapturer?.getSources || typeof screenOcr?.recognize !== 'function') {
      const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
      broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
      return result;
    }
    screenOcrInFlight = true;
    broadcast({ type: 'screen-ocr.started', display: 'primary', region: { ...region }, timestamp: clock() });
    try {
      const primary = screen?.getPrimaryDisplay?.() || capture.getDisplays()?.[0];
      const displayId = primary?.id === undefined || primary?.id === null ? null : String(primary.id);
      const bounds = primary?.bounds || {};
      const displayWidth = Number.isFinite(bounds.width) && bounds.width > 0 ? Math.round(bounds.width) : 1920;
      const displayHeight = Number.isFinite(bounds.height) && bounds.height > 0 ? Math.round(bounds.height) : 1080;
      if (displayId === null || region.x + region.width > displayWidth || region.y + region.height > displayHeight) {
        const result = { ok: false, error: { code: 'INVALID_REGION', message: 'The OCR region must fit inside the primary display.' } };
        broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
        return result;
      }
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: displayWidth, height: displayHeight } });
      const source = sources.find((item) => String(item.display_id || item.id) === String(displayId));
      const thumbnail = source?.thumbnail;
      const size = thumbnail?.getSize?.() || { width: displayWidth, height: displayHeight };
      const scaleX = size.width / displayWidth;
      const scaleY = size.height / displayHeight;
      const crop = {
        x: Math.max(0, Math.floor(region.x * scaleX)),
        y: Math.max(0, Math.floor(region.y * scaleY)),
        width: Math.min(size.width - Math.max(0, Math.floor(region.x * scaleX)), Math.max(1, Math.floor(region.width * scaleX))),
        height: Math.min(size.height - Math.max(0, Math.floor(region.y * scaleY)), Math.max(1, Math.floor(region.height * scaleY))),
      };
      const png = thumbnail?.crop?.(crop)?.toPNG?.();
      if (!png || png.length === 0) {
        const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
        broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
        return result;
      }
      const recognized = await screenOcr.recognize({ png });
      if (!recognized?.ok) {
        const code = screenOcrMessages[recognized?.code] ? recognized.code : 'OCR_UNAVAILABLE';
        const result = { ok: false, error: { code, message: screenOcrMessages[code] } };
        broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
        return result;
      }
      const result = { ok: true, text: recognized.text, language: recognized.language, chars: recognized.chars, region: { ...region } };
      broadcast({ type: 'screen-ocr.result', text: result.text, language: result.language, chars: result.chars, region: result.region, timestamp: clock() });
      const codingResult = coding ? await analyzeCodingText(result.text, result.language, 'screen-ocr-region') : null;
      return coding ? { ...result, coding: codingResult } : result;
    } catch {
      const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
      broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
      return result;
    } finally {
      screenOcrInFlight = false;
    }
  }
  function analyzeCodingText(text, language, source = 'screen-ocr') {
    const run = codingQueue.then(async () => {
      const startedAt = clock();
      broadcast({ type: 'coding-answer.started', timestamp: startedAt });
      const controller = new AbortController();
      codingAbortController = controller;
      const selectedKnowledge = knowledgeContext(text);
      try {
        const activeCoding = coding || localCoding;
        const answer = typeof activeCoding.analyzeStream === 'function'
          ? await activeCoding.analyzeStream({
            text,
            language,
            source,
            ...(selectedKnowledge ? { knowledgeContext: selectedKnowledge } : {}),
            signal: controller.signal,
            onDelta: (delta) => broadcast({ type: 'coding-answer.delta', text: String(delta || ''), timestamp: clock() }),
          })
          : await activeCoding.analyze({ text, language, source, ...(selectedKnowledge ? { knowledgeContext: selectedKnowledge } : {}) });
        const normalized = answer?.ok === false ? answer : { ok: true, ...answer };
        const result = { type: 'coding-answer.result', ...normalized, timestamp: clock() };
        broadcast(result);
        return normalized;
      } catch {
        const failure = controller.signal.aborted
          ? { ok: false, code: 'CODING_ASSISTANT_CANCELLED', status: 'cancelled' }
          : { ok: false, code: 'CODING_ASSISTANT_UNAVAILABLE', status: 'unavailable' };
        broadcast({ type: 'coding-answer.failed', ...failure, timestamp: clock() });
        return failure;
      } finally {
        if (codingAbortController === controller) codingAbortController = null;
      }
    });
    codingQueue = run.catch(() => {});
    return run;
  }
  let ocrShortcutRegistered = false;
  function registerScreenOcrShortcut(globalShortcut) {
    if (ocrShortcutRegistered || typeof globalShortcut?.register !== 'function') return false;
    try {
      ocrShortcutRegistered = globalShortcut.register('CommandOrControl+Shift+O', () => { ocrPrimaryDisplay().catch(() => {}); });
    } catch { ocrShortcutRegistered = false; }
    return ocrShortcutRegistered;
  }
  function unregisterScreenOcrShortcut(globalShortcut) {
    if (!ocrShortcutRegistered) return;
    try { globalShortcut?.unregister?.('CommandOrControl+Shift+O'); } catch {}
    ocrShortcutRegistered = false;
  }
  const handlers = {
    'auth.login': ({ email, password }) => auth.login(email, password),
    'auth.logout': () => serialize(async () => { await stopSession(); await auth.logout(); return { ok: true }; }),
    'auth.get-session': () => auth.getSession(),
    'settings.get-model': () => publicModelSettings(effectiveModelSettings()),
    'settings.test-model': async (payload) => {
      if (audioBusy()) return { ok: false, error: { code: 'MODEL_SETTINGS_BUSY', message: 'Stop the interview session before testing model settings.' } };
      try {
        const current = effectiveModelSettings();
        const settings = normalizeModelSettings({
          endpoint: payload.endpoint === undefined ? current.endpoint : payload.endpoint,
          apiKey: payload.apiKey?.trim() ? payload.apiKey : current.apiKey,
          model: payload.model === undefined ? current.model : payload.model,
          protocol: payload.protocol === undefined ? current.protocol : payload.protocol,
        });
        const provider = createModelProvider({ ...settings, fetchImpl: options.modelProviderFetch || globalThis.fetch });
        const result = await provider.testConnection();
        if (result.ok) return result;
        return { ok: false, error: { code: result.code, message: result.message } };
      } catch (error) {
        return { ok: false, error: { code: 'INVALID_MODEL_SETTINGS', message: error?.message || 'Model settings are invalid.' } };
      }
    },
    'settings.save-model': (payload) => {
      if (audioBusy()) return { ok: false, error: { code: 'MODEL_SETTINGS_BUSY', message: 'Stop the interview session before changing model settings.' } };
      try {
        const current = effectiveModelSettings();
        const next = normalizeModelSettings({
          endpoint: payload.endpoint === undefined ? current.endpoint : payload.endpoint,
          apiKey: payload.apiKey?.trim() ? payload.apiKey : current.apiKey,
          model: payload.model === undefined ? current.model : payload.model,
          protocol: payload.protocol === undefined ? current.protocol : payload.protocol,
        });
        if (!modelSettingsStore) throw new Error('Model settings storage is unavailable.');
        modelSettingsStore.write(next);
        savedModelSettings = next;
        rebuildModelProviders();
        return publicModelSettings(savedModelSettings);
      } catch (error) {
        return { ok: false, error: { code: 'INVALID_MODEL_SETTINGS', message: error?.message || 'Model settings are invalid.' } };
      }
    },
    'settings.clear-model': () => {
      if (audioBusy()) return { ok: false, error: { code: 'MODEL_SETTINGS_BUSY', message: 'Stop the interview session before changing model settings.' } };
      try {
        modelSettingsStore?.clear?.();
        savedModelSettings = null;
        rebuildModelProviders();
        return publicModelSettings(effectiveModelSettings());
      } catch {
        return { ok: false, error: { code: 'MODEL_SETTINGS_CLEAR_FAILED', message: 'Model settings could not be cleared.' } };
      }
    },
    'coding.analyze-text': ({ text, language }) => analyzeCodingText(text, language, 'manual-text').then((result) => ({ ok: true, answer: result })),
    'coding.cancel': () => {
      if (!codingAbortController) return { ok: true, cancelled: false };
      codingAbortController.abort();
      return { ok: true, cancelled: true };
    },
    'knowledge.list': () => knowledgeSnapshot(),
    'knowledge.import': () => importKnowledgeDocument(),
    'knowledge.delete': ({ id }) => {
      if (!knowledge.deleteDocument(id)) return { ok: false, error: { code: 'KNOWLEDGE_DOCUMENT_NOT_FOUND', message: 'Knowledge document was not found.' } };
      return knowledgeSnapshot();
    },
    'knowledge.search': ({ query, limit }) => ({ ok: true, results: knowledge.search(query, { limit }) }),
    'knowledge.get-settings': () => ({ ok: true, settings: knowledge.getSettings() }),
    'knowledge.set-enabled': ({ enabled }) => ({ ok: true, settings: knowledge.setEnabled(enabled) }),
    'interview.suggest': ({ text, language }) => {
      requestSuggestion(text.trim(), { language }, { timestamp: clock(), manual: true });
      return { ok: true, started: true };
    },
    'suggestion.cancel': () => {
      if (!suggestionAbortController) return { ok: true, cancelled: false };
      suggestionAbortController.abort();
      broadcast({ type: 'suggestion.cancelled', code: 'SUGGESTION_CANCELLED', ...(suggestionRequest?.sourceEvent?.manual ? { source: 'manual' } : {}) });
      suggestionRequest = null;
      return { ok: true, cancelled: true };
    },
    'session.start': ({ title, language, notes }) => serialize(() => startSession({ title, language, notes })),
    'session.pause': () => serialize(() => {
      if (session.getSnapshot().state !== 'active') return session.getSnapshot();
      session.pause(); audio.pause(); transcription.pause();
      emit({ type: 'session.paused', source: 'local' }); return session.getSnapshot();
    }),
    'session.resume': () => serialize(() => {
      if (session.getSnapshot().state !== 'paused') return session.getSnapshot();
      session.resume(); transcription.resume(); audio.resume();
      emit({ type: 'session.resumed', source: 'local' }); return session.getSnapshot();
    }),
    'session.stop': () => serialize(stopSession),
    'session.get-current': () => session.getSnapshot(),
    'audio.select-file': chooseAudioFile,
    'audio.use-demo': () => {
      if (audioBusy() || selectingAudio) return { ok: false, error: { code: 'AUDIO_BUSY', message: 'Stop the session before changing its audio input.' } };
      selectedAudio = { source: 'deterministic', label: 'Demo PCM (no microphone)' }; audioState = 'idle'; return audioStatus();
    },
    'audio.get-status': audioStatus,
    'audio.use-microphone': () => {
      if (audioBusy() || selectingAudio) return { ok: false, error: { code: 'AUDIO_BUSY', message: 'Stop the session before changing its audio input.' } };
      selectedAudio = { source: 'microphone', label: 'Microphone' }; audioState = 'idle'; return audioStatus();
    },
    'audio.use-system': () => {
      if (audioBusy() || selectingAudio) return { ok: false, error: { code: 'AUDIO_BUSY', message: 'Stop the session before changing its audio input.' } };
      selectedAudio = { source: 'system', label: 'System audio' }; audioState = 'idle'; return audioStatus();
    },
    'audio.microphone-ready': (payload) => audio.ready?.(payload) || { ok: true, accepted: false },
    'audio.microphone-chunk': (payload) => audio.push?.(payload) || { ok: true, accepted: false },
    'audio.microphone-failed': (payload) => audio.fail?.(payload) || { ok: true, accepted: false },
    'audio.system-ready': (payload) => audio.ready?.(payload) || { ok: true, accepted: false },
    'audio.system-chunk': (payload) => audio.push?.(payload) || { ok: true, accepted: false },
    'audio.system-failed': (payload) => audio.fail?.(payload) || { ok: true, accepted: false },
    'audio.get-system-capabilities': () => systemAudio.probe(),
    'capabilities.get': ({ deep }) => {
      try {
        const report = capabilityProbe({ deep: deep === true });
        return { ok: true, report: { ...report, configuration: { ...(report?.configuration || {}), asr: getAsrDiagnostics(), transcription: transcriptionDiagnostics(), interviewAssistant: assistantDiagnostics(), codingAssistant: codingAssistantDiagnostics() } } };
      }
      catch { return { ok: true, report: { ok: false, code: 'CAPABILITY_PROBE_FAILED', summary: { checked: 0, ready: 0, unavailable: 1, needs_configuration: 0 }, checks: {}, configuration: { asr: getAsrDiagnostics(), transcription: transcriptionDiagnostics(), interviewAssistant: assistantDiagnostics(), codingAssistant: codingAssistantDiagnostics() } } }; }
    },
    'session.list': async () => { await persistenceQueue; const token = auth.getSession?.()?.accessToken; if (!token || typeof sessionApi.list !== 'function') return []; try { return await sessionApi.list(token); } catch { return []; } },
    'session.export': async () => {
      await persistenceQueue;
      const token = auth.getSession?.()?.accessToken;
      if (!token || typeof sessionApi.backup !== 'function') return { ok: false, error: { code: 'AUTH_REQUIRED', message: 'Sign in required' } };
      try { return parseBackupDocument(await sessionApi.backup(token)); } catch { return { ok: false, error: { code: 'SESSION_EXPORT_FAILED', message: 'Unable to export session backup' } }; }
    },
    'session.import': importSessionBackup,
    'session.delete': async ({ id }) => {
      if (id === apiSessionId && audioBusy()) return { ok: false, error: { code: 'SESSION_ACTIVE', message: 'Stop the session before deleting it.' } };
      await persistenceQueue;
      const token = auth.getSession?.()?.accessToken;
      if (!token || typeof sessionApi.delete !== 'function') return { ok: false, error: { code: 'AUTH_REQUIRED', message: 'Sign in required' } };
      try { await sessionApi.delete(token, id); return { ok: true }; } catch { return { ok: false, error: { code: 'SESSION_DELETE_FAILED', message: 'Unable to delete session' } }; }
    },
    'capture.get-displays': () => capture.getDisplays(), 'capture.take-screenshot': ({ displayId }) => capture.takeScreenshot(displayId), 'capture.ocr-screen': () => ocrPrimaryDisplay(), 'capture.ocr-region': (region) => ocrDisplayRegion(region),
    'overlay.set-visible': ({ visible }) => { const overlay = windows.overlay; if (!overlay || overlay.isDestroyed?.()) return { ok: false, error: { code: 'OVERLAY_UNAVAILABLE', message: 'Overlay is unavailable' } }; visible ? overlay.show() : overlay.hide(); return { ok: true, visible }; },
    'overlay.set-bounds': (bounds) => { const overlay = windows.overlay; if (!overlay || overlay.isDestroyed?.()) return { ok: false, error: { code: 'OVERLAY_UNAVAILABLE', message: 'Overlay is unavailable' } }; if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return { ok: false, error: { code: 'INVALID_BOUNDS', message: 'Invalid overlay bounds' } }; overlay.setBounds(bounds); return { ok: true, bounds: { ...bounds } }; },
    'app.get-version': () => electron?.app?.getVersion?.() || options.version || DEFAULT_VERSION,
  };
  const router = createIpcRouter(handlers);
  function releaseDashboardCapture() {
    if (selectedAudio.source !== 'microphone' || !audioBusy()) return;
    // Revoke the capability immediately, even if persistence is still draining.
    audio.pause(); serialize(stopSession).catch(() => {});
  }
  function createWindow(kind, windowOptions = {}) {
    if (!electron?.BrowserWindow) return null;
    const isOverlay = kind === 'overlay';
    const win = new electron.BrowserWindow({ width: isOverlay ? 420 : 1120, height: isOverlay ? 240 : 760, ...windowOptions, webPreferences: { ...(windowOptions.webPreferences || {}), contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, '../preload/index.cjs') }, show: !isOverlay, transparent: isOverlay, frame: !isOverlay, alwaysOnTop: isOverlay });
    win.webContents?.on?.('will-navigate', (event) => event.preventDefault()); win.webContents?.on?.('will-redirect', (event) => event.preventDefault()); win.webContents?.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    if (!isOverlay) {
      win.webContents?.on?.('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) releaseDashboardCapture(); });
      win.webContents?.on?.('render-process-gone', releaseDashboardCapture);
      win.webContents?.on?.('destroyed', releaseDashboardCapture);
    }
    win.on?.('closed', () => { if (windows[kind] === win) { if (!isOverlay) releaseDashboardCapture(); windows[kind] = null; } });
    const loaded = win.loadFile?.(path.join(__dirname, '../renderer', isOverlay ? 'overlay.html' : 'index.html'));
    loaded?.catch?.(() => { broadcast({ type: 'app.error', message: 'A desktop page could not be loaded.' }); });
    windows[kind] = win; return win;
  }
  function createWindows() { if (!windows.dashboard || windows.dashboard.isDestroyed?.()) createWindow('dashboard'); if (!windows.overlay || windows.overlay.isDestroyed?.()) createWindow('overlay'); return { ...windows }; }
  function registerIpc(ipcMain) {
    ipcMain?.handle?.('local-rebuild:invoke', (event, command, payload) => {
      const trusted = Object.values(windows).some((win) => win && win.webContents === event?.sender);
      if (!trusted || event.senderFrame !== event.sender.mainFrame) return { ok: false, error: { code: 'INVALID_CONTEXT', message: 'Invalid renderer context' } };
      const dashboardOnlyCommand = typeof command === 'string' && (command.startsWith('audio.microphone-') || command.startsWith('audio.system-') || command.startsWith('knowledge.') || command === 'audio.use-microphone' || command === 'audio.use-system' || command === 'audio.get-system-capabilities' || command === 'capture.ocr-screen' || command === 'capture.ocr-region' || command === 'coding.analyze-text' || command === 'coding.cancel' || (['microphone', 'system'].includes(selectedAudio.source) && ['session.start', 'session.resume'].includes(command)));
      if (dashboardOnlyCommand && (event.sender !== windows.dashboard?.webContents || event.sender.getURL() !== dashboardUrl)) return { ok: false, error: { code: 'INVALID_CONTEXT', message: 'Invalid renderer context' } };
      return router.dispatch(command, payload, { source: 'renderer', windowId: event.sender.id });
    });
  }
  let shutdownPromise;
  const shutdown = () => {
    shutdownPromise ||= serialize(async () => { unregisterScreenOcrShortcut(electron?.globalShortcut); await stopSession(); audio.stop(); transcription.stop(); await asrSupervisor?.stop?.(); await suggestionQueue; await codingQueue; await persistenceQueue; await stopApi(); });
    return shutdownPromise;
  };
  return { localApi, sessionApi, ensureApiStarted, getApiAddress: () => localApi.address(), stopApi, shutdown, flushSessionEvents: () => persistenceQueue, get offline() { return offline; }, setOfflineMode: () => { offline = true; }, auth, session, get audio() { return audio; }, capture, systemAudio, screenOcr, transcription, asrSupervisor, knowledge, get suggestions() { return suggestions; }, get coding() { return coding; }, modelSettingsStore, router, handlers, windows, createWindow, createWindows, registerIpc, registerMediaPermissions, registerScreenOcrShortcut, unregisterScreenOcrShortcut, ocrPrimaryDisplay, emit };
}

function runElectronApp(electron) {
  const { app, ipcMain, screen, desktopCapturer } = electron;
  const userData = app.getPath('userData');
  const deps = createAppDependencies({ electron, screen, desktopCapturer, localApi: electron.__localApi, storePath: path.join(userData, 'local-rebuild-auth.json'), sessionStorePath: path.join(userData, 'local-rebuild-sessions.json'), settingsPath: path.join(userData, 'local-rebuild-model-settings.json'), knowledgePath: path.join(userData, 'local-rebuild-knowledge.json') });
  deps.registerIpc(ipcMain);
  app.whenReady().then(async () => { deps.registerMediaPermissions(); deps.registerScreenOcrShortcut(electron.globalShortcut); try { await deps.ensureApiStarted(); } catch { deps.setOfflineMode(); } deps.createWindows(); });
  let quitting = false;
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault(); quitting = true;
    deps.shutdown().finally(() => app.quit());
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
  app.on('activate', () => deps.createWindows());
  return deps;
}
if (process.versions?.electron && process.type === 'browser') { try { runElectronApp(require('electron')); } catch (error) { console.error('Unable to start local rebuild:', error.message); } }
module.exports = { createAppDependencies, runElectronApp };
