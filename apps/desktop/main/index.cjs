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
const { analyzeInterviewQuestion, createSuggestionProvider } = require('../../../packages/providers/suggestions.cjs');
const { createHttpInterviewAssistant } = require('../../../packages/providers/interview-assistant-http.cjs');
const { createCodingAssistantProvider } = require('../../../packages/providers/coding-assistant.cjs');
const { createHttpCodingAssistant } = require('../../../packages/providers/coding-assistant-http.cjs');
const { createModelProvider, resolveModelEndpoint } = require('../../../packages/providers/model-provider.cjs');
const { createModelSettingsStore, modelProfileFingerprint, normalizeModelSettings, publicModelSettings } = require('../../../packages/core/model-settings.cjs');
const { DEFAULT_DESKTOP_SHELL_SETTINGS, createDesktopShellSettingsStore, normalizeDesktopShellSettings } = require('../../../packages/core/desktop-shell.cjs');
const { createLocalApi } = require('../../../services/local-api/server.cjs');
const { parseBackupDocument } = require('../../../packages/core/backup.cjs');
const { buildReport: buildCapabilityReport } = require('../../../tools/local-capability-preflight.cjs');
const { inspectEnvironment: inspectOcrEnvironment } = require('../../../tools/screen-ocr-preflight.cjs');
const { runVerification: verifyOcr } = require('../../../tools/screen-ocr-verify.cjs');
const { buildAsrDiagnostics } = require('../../../packages/core/asr-diagnostics.cjs');
const { DEFAULT_MAX_PDF_BYTES, extractPdfText } = require('../../../packages/core/pdf-text.cjs');
const { buildInterviewReview } = require('../../../packages/core/review.cjs');
const { createCareerStore } = require('../../../packages/core/career.cjs');
const { buildCapabilityDashboard } = require('../../../packages/core/capability.cjs');
const { createOcrWatch } = require('../../../packages/core/ocr-watch.cjs');
const { optimizeResume } = require('../../../packages/core/resume.cjs');
const { createUpdateChecker, isTrustedUpdateUrl } = require('../../../packages/core/update-check.cjs');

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
    clear: (token) => request('DELETE', '/sessions', token),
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
  const career = options.careerStore || createCareerStore(options.careerPath || null, { clock, fs: options.careerFs || fs, idFactory: options.careerIdFactory || randomUUID });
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
  function knowledgeSelection(text) {
    try {
      const context = knowledge.buildContext(String(text || '')) || {};
      const seen = new Set();
      const sources = (Array.isArray(context.results) ? context.results : []).filter((result) => {
        const key = `${result.title || ''}\u0000${result.sourceName || ''}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return result && typeof result.sourceName === 'string';
      }).slice(0, 8).map((result) => ({
        title: String(result.title || result.sourceName || 'Local reference').slice(0, 120),
        sourceName: String(result.sourceName).slice(0, 180),
        score: Number.isFinite(result.score) ? result.score : 0,
      }));
      return { text: typeof context.text === 'string' ? context.text : '', sources };
    } catch { return { text: '', sources: [] }; }
  }
  function attachKnowledgeSources(event, sources) {
    return Array.isArray(sources) && sources.length ? { ...event, knowledgeSources: sources } : event;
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
  async function analysisSessions() {
    await persistenceQueue;
    const token = auth.getSession?.()?.accessToken;
    let saved = [];
    if (token && typeof sessionApi.list === 'function') {
      try { saved = await sessionApi.list(token); } catch { saved = []; }
    }
    const current = session.getSnapshot();
    if (current.events?.length && !saved.some((candidate) => candidate?.id === current.id)) saved = [...saved, current];
    return saved;
  }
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
  try {
    const storedSettings = modelSettingsStore?.read?.() || null;
    savedModelSettings = storedSettings ? normalizeModelSettings(storedSettings) : null;
  } catch { savedModelSettings = null; }
  const explicitAssistant = options.assistant || null;
  const explicitSuggestions = options.suggestions || null;
  const explicitCoding = options.coding || options.codingAssistant || null;
  const environmentModelSettings = () => {
    const legacy = {
      endpoint: options.codingAssistantEndpoint ?? options.assistantEndpoint ?? process.env.CODING_HELP_CODING_URL ?? process.env.CODING_HELP_ASSISTANT_URL,
      apiKey: options.codingAssistantApiKey ?? options.assistantApiKey ?? process.env.CODING_HELP_CODING_API_KEY ?? process.env.CODING_HELP_ASSISTANT_API_KEY,
      model: options.codingAssistantModel ?? options.assistantModel ?? process.env.CODING_HELP_CODING_MODEL ?? process.env.CODING_HELP_ASSISTANT_MODEL,
      protocol: options.modelProtocol ?? process.env.CODING_HELP_MODEL_PROTOCOL ?? 'auto',
    };
    const profile = (endpoint, apiKey, model, protocol) => ({ endpoint: endpoint || '', apiKey: apiKey || '', model: model || '', protocol: protocol || 'auto' });
    try {
      return normalizeModelSettings({ profiles: {
        interview: profile(options.interviewEndpoint ?? process.env.CODING_HELP_INTERVIEW_URL ?? legacy.endpoint, options.interviewApiKey ?? process.env.CODING_HELP_INTERVIEW_API_KEY ?? legacy.apiKey, options.interviewModel ?? process.env.CODING_HELP_INTERVIEW_MODEL ?? legacy.model, options.interviewProtocol ?? process.env.CODING_HELP_INTERVIEW_PROTOCOL ?? legacy.protocol),
        coding: profile(options.codingAssistantEndpoint ?? process.env.CODING_HELP_CODING_URL ?? legacy.endpoint, options.codingAssistantApiKey ?? process.env.CODING_HELP_CODING_API_KEY ?? legacy.apiKey, options.codingAssistantModel ?? process.env.CODING_HELP_CODING_MODEL ?? legacy.model, options.codingProtocol ?? process.env.CODING_HELP_CODING_PROTOCOL ?? legacy.protocol),
        transcription: profile(options.transcriptionModelEndpoint ?? process.env.CODING_HELP_TRANSCRIPTION_MODEL_URL ?? legacy.endpoint, options.transcriptionModelApiKey ?? process.env.CODING_HELP_TRANSCRIPTION_API_KEY ?? legacy.apiKey, options.transcriptionModel ?? process.env.CODING_HELP_TRANSCRIPTION_MODEL ?? legacy.model, options.transcriptionModelProtocol ?? process.env.CODING_HELP_TRANSCRIPTION_PROTOCOL ?? legacy.protocol),
      } });
    } catch { return normalizeModelSettings({}); }
  };
  const effectiveModelSettings = () => savedModelSettings || environmentModelSettings();
  const effectiveModelProfile = (name) => effectiveModelSettings().profiles?.[name] || effectiveModelSettings();
  let assistant = explicitAssistant;
  let assistantEndpoint = null;
  function rebuildAssistant() {
    if (explicitAssistant) { assistant = explicitAssistant; assistantEndpoint = null; return; }
    const settings = effectiveModelProfile('interview');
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
  const assistantDiagnostics = () => ({ mode: assistant ? 'remote' : 'local', endpointConfigured: Boolean(assistantEndpoint), modelConfigured: Boolean(effectiveModelProfile('interview').model), profile: 'interview' });
  let codingRemote = null;
  let codingAssistantEndpoint = null;
  let coding = explicitCoding;
  let codingComparators = [];
  let codingModelLabel = 'primary';
  function rebuildCoding() {
    if (explicitCoding) { coding = explicitCoding; codingRemote = null; codingAssistantEndpoint = null; codingComparators = []; codingModelLabel = 'primary'; return; }
    const settings = effectiveModelProfile('coding');
    codingAssistantEndpoint = settings.endpoint || null;
    codingModelLabel = settings.model || 'primary';
    codingRemote = null;
    if (codingAssistantEndpoint) {
      try {
        codingRemote = createHttpCodingAssistant({ endpoint: codingAssistantEndpoint, apiKey: settings.apiKey, model: settings.model, protocol: settings.protocol, fetchImpl: options.codingAssistantFetch || globalThis.fetch });
      } catch { codingRemote = null; }
    }
    coding = codingRemote ? createCodingAssistantProvider({ remote: codingRemote }) : null;
    codingComparators = [];
    for (const [index, profile] of (settings.alternates || []).entries()) {
      try {
        const remote = createHttpCodingAssistant({ endpoint: profile.endpoint, apiKey: profile.apiKey, model: profile.model, protocol: profile.protocol, fetchImpl: options.codingAssistantFetch || globalThis.fetch });
        codingComparators.push({ model: profile.model || `alternate-${index + 1}`, provider: createCodingAssistantProvider({ remote }) });
      } catch {}
    }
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
      const settings = effectiveModelProfile('transcription');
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
  const codingAssistantDiagnostics = () => ({ mode: codingRemote ? 'remote' : coding ? 'custom' : 'unconfigured', endpointConfigured: Boolean(codingAssistantEndpoint), modelConfigured: Boolean(effectiveModelProfile('coding').model), alternateModels: codingComparators.length, profile: 'coding' });
  const transcriptionDiagnostics = () => ({ mode: transcription.getMode?.() || 'demo', endpointConfigured: Boolean(transcription.getEndpoint?.()), remote: transcription.getMode?.() === 'remote-http', profile: 'transcription', modelConfigured: Boolean(effectiveModelProfile('transcription').model) });
  const ocrOptions = bundledScreenOcrOptions(options);
  const capabilityProbe = options.capabilityProbe || ((request = {}) => buildCapabilityReport({
    deep: request.deep === true,
    ocrProbe: () => inspectOcrEnvironment(ocrOptions),
    ocrVerify: () => verifyOcr({ recognizer: createScreenOcrProvider(ocrOptions).recognize }),
  }));
  const electron = options.electron || null;
  const platform = options.platform || process.platform;
  const arch = options.arch || process.arch;
  const version = options.version || electron?.app?.getVersion?.() || DEFAULT_VERSION;
  const updateChecker = options.updateChecker || createUpdateChecker({
    currentVersion: version,
    platform,
    arch,
    endpoint: options.updateEndpoint || process.env.CODING_HELP_UPDATE_URL,
    fetchImpl: options.updateFetch || globalThis.fetch,
  });
  const desktopCapturer = options.desktopCapturer || electron?.desktopCapturer;
  const systemAudio = options.systemAudio || createSystemAudioCapabilityProvider({ platform: process.platform, desktopCapturer });
  const screenOcr = options.screenOcr || createScreenOcrProvider(bundledScreenOcrOptions(options));
  const screen = options.screen || electron?.screen;
  const deferDisplayListeners = options.deferDisplayListeners === true;
  const windows = { dashboard: null, overlay: null, regionPicker: null };
  const displayListeners = [];
  const dashboardUrl = pathToFileURL(path.join(__dirname, '../renderer/index.html')).href;
  const regionPickerUrl = pathToFileURL(path.join(__dirname, '../renderer/region-picker.html')).href;
  const shellSettingsStore = options.shellSettingsStore || (options.shellSettingsPath ? createDesktopShellSettingsStore(options.shellSettingsPath) : null);
  let shellSettings = DEFAULT_DESKTOP_SHELL_SETTINGS;
  try { shellSettings = normalizeDesktopShellSettings(shellSettingsStore?.read?.() || DEFAULT_DESKTOP_SHELL_SETTINGS); } catch { shellSettings = DEFAULT_DESKTOP_SHELL_SETTINGS; }
  const shellState = { bossKeyHidden: false, trayAvailable: false, appQuitting: false, overlayVisible: false, registeredShortcuts: new Set(), protectedWindows: new Set(), overlayInteractionApplied: false };
  const sharedStealthSupported = platform === 'win32' || platform === 'darwin';
  function getShellStatus() {
    const windowKinds = ['dashboard', 'overlay', ...(windows.regionPicker ? ['region-picker'] : [])];
    const protectedCount = windowKinds.filter((kind) => shellState.protectedWindows.has(kind)).length;
    return {
      sharedStealth: shellSettings.sharedStealth,
      sharedStealthSupported,
      sharedStealthApplied: sharedStealthSupported && shellSettings.sharedStealth && windowKinds.length > 0 && protectedCount === windowKinds.length,
      minimizeToTray: shellSettings.minimizeToTray,
      overlayClickThrough: shellSettings.overlayClickThrough,
      overlayClickThroughApplied: shellState.overlayInteractionApplied,
      bossKeyHidden: shellState.bossKeyHidden,
      trayAvailable: shellState.trayAvailable,
      overlayVisible: shellState.overlayVisible,
      shortcuts: [...shellState.registeredShortcuts],
    };
  }
  function getDataInventory() {
    const careerSnapshot = career.snapshot();
    const model = effectiveModelSettings();
    const profiles = Object.values(model.profiles || {});
    return {
      sessions: Number(localApi.getSessionCount?.() || 0),
      knowledgeDocuments: knowledge.listDocuments().length,
      applications: careerSnapshot.applications.length,
      offers: careerSnapshot.offers.length,
      modelConfigured: profiles.some((profile) => Boolean(profile.endpoint)),
      apiKeyStored: profiles.some((profile) => Boolean(profile.apiKey || profile.alternates?.some((profile) => profile.apiKey))),
    };
  }
  async function getPrivacyStatus() {
    const model = effectiveModelSettings();
    const profiles = Object.values(model.profiles || {});
    return {
      ok: true,
      ...getShellStatus(),
      platform,
      dataInventory: getDataInventory(),
      remoteDataFlow: profiles.some((profile) => profile.endpoint) ? 'model-on-demand' : 'local-only',
      remoteDataDescription: profiles.some((profile) => profile.endpoint) ? 'Only model-backed features send their required input to their configured endpoint.' : 'No model endpoint is configured; interview data stays on this device unless you export it.',
    };
  }
  async function clearLocalData() {
    if (audioBusy()) return { ok: false, error: { code: 'PRIVACY_CLEAR_BUSY', message: 'Stop the interview session before clearing local data.' } };
    await persistenceQueue;
    try {
      const cleared = [];
      if (typeof localApi.clearSessions === 'function') localApi.clearSessions();
      else if (typeof sessionApi.clear === 'function') {
        const token = auth.getSession?.()?.accessToken;
        if (token) await sessionApi.clear(token);
      }
      cleared.push('sessions');
      knowledge.clearData?.();
      cleared.push('knowledge');
      career.clearData?.();
      cleared.push('career');
      modelSettingsStore?.clear?.();
      savedModelSettings = null;
      rebuildModelProviders();
      cleared.push('model');
      localApi.clearAuthTokens?.();
      await auth.logout?.();
      cleared.push('auth');
      apiSessionId = null;
      return { ok: true, cleared, dataInventory: getDataInventory() };
    } catch {
      return { ok: false, error: { code: 'PRIVACY_CLEAR_FAILED', message: 'Local data could not be cleared completely.' } };
    }
  }
  function publishShellStatus() { broadcast({ type: 'shell.status', ...getShellStatus(), timestamp: clock() }); }
  function applySharedStealth(kind, win) {
    shellState.protectedWindows.delete(kind);
    if (!['dashboard', 'overlay', 'region-picker'].includes(kind)) return false;
    if (!sharedStealthSupported || typeof win?.setContentProtection !== 'function') return false;
    try {
      win.setContentProtection(shellSettings.sharedStealth);
      shellState.protectedWindows.add(kind);
      return true;
    } catch { return false; }
  }
  function setSharedStealth(enabled) {
    try {
      shellSettings = normalizeDesktopShellSettings({ ...shellSettings, sharedStealth: enabled });
      shellSettingsStore?.write?.(shellSettings);
      for (const [kind, windowKey] of [['dashboard', 'dashboard'], ['overlay', 'overlay'], ['region-picker', 'regionPicker']]) applySharedStealth(kind, windows[windowKey]);
      publishShellStatus();
      return { ok: true, ...getShellStatus() };
    } catch { return { ok: false, error: { code: 'PRIVACY_SETTINGS_FAILED', message: 'Shared stealth settings could not be saved.' } }; }
  }
  function setMinimizeToTray(enabled) {
    try {
      shellSettings = normalizeDesktopShellSettings({ ...shellSettings, minimizeToTray: enabled });
      shellSettingsStore?.write?.(shellSettings);
      publishShellStatus();
      return { ok: true, ...getShellStatus() };
    } catch { return { ok: false, error: { code: 'PRIVACY_SETTINGS_FAILED', message: 'Tray behavior settings could not be saved.' } }; }
  }
  function applyOverlayClickThrough() {
    const overlay = windows.overlay;
    shellState.overlayInteractionApplied = false;
    if (!overlay || overlay.isDestroyed?.() || typeof overlay.setIgnoreMouseEvents !== 'function') return false;
    try {
      overlay.setIgnoreMouseEvents(shellSettings.overlayClickThrough, { forward: true });
      shellState.overlayInteractionApplied = true;
      return true;
    } catch { return false; }
  }
  function setOverlayClickThrough(enabled) {
    try {
      shellSettings = normalizeDesktopShellSettings({ ...shellSettings, overlayClickThrough: enabled });
      shellSettingsStore?.write?.(shellSettings);
      applyOverlayClickThrough();
      publishShellStatus();
      return { ok: true, ...getShellStatus() };
    } catch { return { ok: false, error: { code: 'OVERLAY_SETTINGS_FAILED', message: 'Overlay interaction settings could not be saved.' } }; }
  }
  function setTrayAvailable(available) { shellState.trayAvailable = available === true; publishShellStatus(); }
  function setAppQuitting(value) { shellState.appQuitting = value === true; }
  function showDashboard() {
    if (shellState.bossKeyHidden) toggleBossKey();
    const dashboard = windows.dashboard;
    if (!dashboard || dashboard.isDestroyed?.()) return { ok: false, error: { code: 'DASHBOARD_UNAVAILABLE', message: 'Dashboard is unavailable.' } };
    dashboard.show?.(); dashboard.focus?.();
    return { ok: true };
  }
  function toggleBossKey() {
    shellState.bossKeyHidden = !shellState.bossKeyHidden;
    for (const win of Object.values(windows)) {
      if (!win || win.isDestroyed?.()) continue;
      shellState.bossKeyHidden ? win.hide?.() : win.show?.();
    }
    publishShellStatus();
    return { ok: true, hidden: shellState.bossKeyHidden };
  }
  function setOverlayVisible(visible) {
    const overlay = windows.overlay;
    if (!overlay || overlay.isDestroyed?.()) return { ok: false, error: { code: 'OVERLAY_UNAVAILABLE', message: 'Overlay is unavailable' } };
    shellState.overlayVisible = visible === true;
    shellState.overlayVisible ? overlay.show?.() : overlay.hide?.();
    publishShellStatus();
    return { ok: true, visible: shellState.overlayVisible };
  }
  function listDisplays() {
    let primary = null;
    let nativeDisplays = [];
    try { primary = screen?.getPrimaryDisplay?.() || null; } catch {}
    try {
      const listed = typeof screen?.getAllDisplays === 'function' ? screen.getAllDisplays() : [];
      nativeDisplays = Array.isArray(listed) ? listed : [];
    } catch { nativeDisplays = []; }
    let fallbackDisplays = nativeDisplays;
    if (!fallbackDisplays.length) {
      try {
        const listed = capture.getDisplays?.();
        fallbackDisplays = Array.isArray(listed) ? listed : [];
      } catch { fallbackDisplays = []; }
    }
    const displays = [...fallbackDisplays];
    if (primary && !displays.some((display) => String(display.id) === String(primary.id))) displays.unshift(primary);
    const primaryId = primary?.id === undefined || primary?.id === null ? 'primary' : String(primary.id);
    return displays.map((display) => {
      const bounds = display?.bounds || {};
      const x = Number.isFinite(bounds.x) ? bounds.x : 0;
      const y = Number.isFinite(bounds.y) ? bounds.y : 0;
      const id = display?.id === undefined || display?.id === null ? (display === primary ? 'primary' : null) : String(display.id);
      if (!id || ![bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return null;
      return { id, bounds: { x: Math.round(x), y: Math.round(y), width: Math.round(bounds.width), height: Math.round(bounds.height) }, primary: id === primaryId };
    }).filter(Boolean);
  }
  function getDisplayInfo(displayId = null) {
    const displays = listDisplays();
    if (displayId !== null && displayId !== undefined && displayId !== '') return displays.find((display) => display.id === String(displayId)) || null;
    return displays.find((display) => display.primary) || displays[0] || null;
  }
  function normalizeOcrRegion(region, display) {
    const bounds = display?.bounds || {};
    if (!region || typeof region !== 'object' || !display || ![bounds.width, bounds.height].every(Number.isFinite)) return null;
    const values = ['x', 'y', 'width', 'height'].map((key) => Number(region[key]));
    if (values.some((value) => !Number.isFinite(value))) return null;
    const [x, y, width, height] = values.map((value) => Math.floor(value));
    if (x < 0 || y < 0 || width < 1 || height < 1 || x + width > bounds.width || y + height > bounds.height) return null;
    return { x, y, width, height };
  }
  function closeRegionPicker() {
    const picker = windows.regionPicker;
    const previousDisplayId = regionPickerDisplayId;
    regionPickerDisplayId = null;
    if (!picker) return previousDisplayId;
    try { picker.close?.(); } catch { try { picker.destroy?.(); } catch {} }
    if (windows.regionPicker === picker) windows.regionPicker = null;
    return previousDisplayId;
  }
  let regionPickerDisplayId = null;
  function pickOcrRegion(displayId = null) {
    const display = getDisplayInfo(displayId);
    const bounds = display?.bounds;
    if (!display || !bounds) return { ok: false, error: { code: 'DISPLAY_NOT_FOUND', message: 'The selected display is unavailable.' } };
    const existing = windows.regionPicker;
    if (existing && !existing.isDestroyed?.()) {
      if (regionPickerDisplayId !== display.id) closeRegionPicker();
      else {
        existing.show?.(); existing.focus?.();
        return { ok: true, alreadyOpen: true };
      }
    }
    const picker = createWindow('region-picker', bounds);
    if (!picker) return { ok: false, error: { code: 'REGION_PICKER_UNAVAILABLE', message: 'The screen selection window is unavailable.' } };
    regionPickerDisplayId = display.id;
    picker.show?.(); picker.focus?.();
    return { ok: true, started: true, bounds };
  }
  function selectOcrRegion(region) {
    const displayId = region?.displayId || regionPickerDisplayId;
    const display = getDisplayInfo(displayId);
    const bounds = display?.bounds;
    closeRegionPicker();
    const normalized = normalizeOcrRegion(region, display);
    if (!display || !bounds || !normalized) return { ok: false, error: { code: 'INVALID_REGION', message: 'The OCR region must fit inside the selected display.' } };
    return ocrDisplayRegion(normalized, display.id);
  }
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
  function publishDisplayChange(reason) {
    const displays = listDisplays();
    if (regionPickerDisplayId && (reason === 'display-metrics-changed' || !displays.some((display) => String(display.id) === String(regionPickerDisplayId)))) {
      const pickerDisplayId = closeRegionPicker();
      broadcast({ type: 'capture.region-picker-invalidated', display: pickerDisplayId, reason: reason === 'display-metrics-changed' ? 'display-changed' : 'display-unavailable', timestamp: clock() });
    }
    broadcast({ type: 'capture.displays-changed', displays, reason, timestamp: clock() });
  }
  function registerDisplayListeners() {
    if (typeof screen?.on !== 'function' || displayListeners.length) return;
    for (const eventName of ['display-added', 'display-removed', 'display-metrics-changed']) {
      const listener = () => publishDisplayChange(eventName);
      try {
        screen.on(eventName, listener);
        displayListeners.push({ eventName, listener });
      } catch {}
    }
  }
  function unregisterDisplayListeners() {
    for (const { eventName, listener } of displayListeners.splice(0)) {
      try { screen.removeListener?.(eventName, listener); } catch {}
    }
  }
  if (!deferDisplayListeners) registerDisplayListeners();
  function publishSuggestion(result, sourceEvent, knowledgeSources = []) {
    if (!result?.text) return;
    if (result.fallback) {
      broadcast({
        type: 'suggestion.fallback',
        code: typeof result.fallbackCode === 'string' ? result.fallbackCode : 'MODEL_UNAVAILABLE',
        message: 'Model unavailable; local coaching used.',
        ...(sourceEvent.manual ? { source: 'manual' } : {}),
      });
    }
    emit(attachKnowledgeSources({ type: 'suggestion', ...result, timestamp: sourceEvent.timestamp || clock(), ...(sourceEvent.demo ? { demo: true } : {}), ...(sourceEvent.manual ? { manual: true } : {}) }, knowledgeSources));
  }
  function requestSuggestion(text, context = {}, sourceEvent = {}) {
    const canStream = typeof suggestions.suggestStream === 'function';
    if (canStream) suggestionAbortController?.abort();
    const controller = canStream ? new AbortController() : null;
    const request = { controller, sourceEvent };
    suggestionAbortController = controller;
    suggestionRequest = request;
    const selectedKnowledge = knowledgeSelection(text);
    const suggestionContext = { ...context, ...(selectedKnowledge.text ? { knowledgeContext: selectedKnowledge.text } : {}) };
    broadcast({ type: 'suggestion.started', timestamp: sourceEvent.timestamp || clock(), ...(sourceEvent.manual ? { source: 'manual' } : {}) });
    const result = canStream
      ? suggestions.suggestStream(text, suggestionContext, {
        signal: controller.signal,
        onDelta: (value) => broadcast({ type: 'suggestion.delta', text: String(value || ''), timestamp: clock() }),
      })
      : suggestions.suggest(text, suggestionContext);
    if (result?.then) {
      const run = suggestionQueue.then(() => result).then((suggestion) => {
        if (!controller?.signal.aborted) publishSuggestion(suggestion, sourceEvent, selectedKnowledge.sources);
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
    if (!controller?.signal.aborted) publishSuggestion(result, sourceEvent, selectedKnowledge.sources);
    if (suggestionAbortController === controller) suggestionAbortController = null;
    if (suggestionRequest === request) suggestionRequest = null;
    return result;
  }
  const emit = (event) => {
    broadcast(event); persistEvent(event);
    if (event?.type === 'transcript.final') {
      const detection = analyzeInterviewQuestion(event.text);
      emit({ type: 'interview.question-detected', ...detection, timestamp: event.timestamp || clock() });
      requestSuggestion(event.text, { language: event.language, timestamp: event.timestamp, detection }, event);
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
  let ocrWatch = null;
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
      ocrWatch?.stop();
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
    ocrWatch?.stop();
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
    getDisplays: () => {
      const primary = screen?.getPrimaryDisplay?.();
      const displays = typeof screen?.getAllDisplays === 'function' ? screen.getAllDisplays() : primary ? [primary] : [];
      if (primary && !displays.some((display) => String(display.id) === String(primary.id))) displays.unshift(primary);
      const primaryId = primary?.id === undefined || primary?.id === null ? 'primary' : String(primary.id);
      return displays.map((display) => {
        const id = display?.id === undefined || display?.id === null ? (display === primary ? 'primary' : null) : String(display.id);
        return id ? { id, bounds: { ...display.bounds }, primary: id === primaryId } : null;
      }).filter(Boolean);
    },
    screenshot: async (displayId) => {
      if (!desktopCapturer?.getSources) return { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: 'Screen capture is unavailable' } };
      const display = getDisplayInfo(displayId);
      if (!display) return { ok: false, error: { code: 'DISPLAY_NOT_FOUND', message: 'Display not found' } };
      const width = Math.max(1, Math.round(display.bounds.width));
      const height = Math.max(1, Math.round(display.bounds.height));
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
      const targetId = String(display.id);
      const source = sources.find((item) => String(item.display_id || item.id) === targetId);
      if (!source) return { ok: false, error: { code: 'DISPLAY_NOT_FOUND', message: 'Display not found' } };
      const dataUrl = source.thumbnail?.toDataURL?.();
      return dataUrl ? { ok: true, displayId: targetId, dataUrl } : { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: 'Screen capture is unavailable' } };
    },
  });
  let screenOcrInFlight = false;
  const screenOcrMessages = {
    OCR_UNAVAILABLE: 'Local screen OCR is unavailable. Install Tesseract with Chinese and English language data.',
    OCR_TIMEOUT: 'Screen OCR timed out. Try again with a simpler screen.',
    OCR_INVALID_RESULT: 'Screen OCR returned invalid data.',
    CAPTURE_UNAVAILABLE: 'Screen capture is unavailable.',
    DISPLAY_NOT_FOUND: 'The selected display is unavailable.',
  };
  async function ocrPrimaryDisplay(displayId = null, { analyze = true, broadcastResult = true } = {}) {
    if (screenOcrInFlight) return { ok: false, error: { code: 'OCR_BUSY', message: 'Screen OCR is already running.' } };
    if (!desktopCapturer?.getSources || typeof screenOcr?.recognize !== 'function') {
      const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
      broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
      return result;
    }
    screenOcrInFlight = true;
    const selectedDisplay = getDisplayInfo(displayId);
    broadcast({ type: 'screen-ocr.started', display: selectedDisplay?.id || 'primary', timestamp: clock() });
    try {
      const target = getDisplayInfo(displayId);
      const targetId = target?.id || null;
      if (!target || targetId === null) {
        const result = { ok: false, error: { code: 'DISPLAY_NOT_FOUND', message: screenOcrMessages.DISPLAY_NOT_FOUND } };
        broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
        return result;
      }
      const bounds = target.bounds || {};
      const width = Number.isFinite(bounds.width) && bounds.width > 0 ? Math.round(bounds.width) : 1920;
      const height = Number.isFinite(bounds.height) && bounds.height > 0 ? Math.round(bounds.height) : 1080;
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } });
      const source = sources.find((item) => String(item.display_id || item.id) === String(targetId));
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
      if (broadcastResult) broadcast({ type: 'screen-ocr.result', text: result.text, language: result.language, chars: result.chars, timestamp: clock() });
      const codingResult = analyze && coding ? await analyzeCodingText(result.text, result.language) : null;
      return coding ? { ...result, coding: codingResult } : result;
    } catch {
      const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
      broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
      return result;
    } finally {
      screenOcrInFlight = false;
    }
  }
  async function ocrDisplayRegion(region, displayId = null) {
    if (screenOcrInFlight) return { ok: false, error: { code: 'OCR_BUSY', message: 'Screen OCR is already running.' } };
    if (!desktopCapturer?.getSources || typeof screenOcr?.recognize !== 'function') {
      const result = { ok: false, error: { code: 'CAPTURE_UNAVAILABLE', message: screenOcrMessages.CAPTURE_UNAVAILABLE } };
      broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
      return result;
    }
    screenOcrInFlight = true;
    const selectedDisplay = getDisplayInfo(displayId);
    broadcast({ type: 'screen-ocr.started', display: selectedDisplay?.id || 'primary', region: { ...region }, timestamp: clock() });
    try {
      const target = getDisplayInfo(displayId);
      const targetId = target?.id || null;
      const bounds = target?.bounds || {};
      const displayWidth = Number.isFinite(bounds.width) && bounds.width > 0 ? Math.round(bounds.width) : 1920;
      const displayHeight = Number.isFinite(bounds.height) && bounds.height > 0 ? Math.round(bounds.height) : 1080;
      const normalizedRegion = normalizeOcrRegion(region, target);
      if (targetId === null || !normalizedRegion) {
        const result = { ok: false, error: { code: 'INVALID_REGION', message: 'The OCR region must fit inside the selected display.' } };
        broadcast({ type: 'screen-ocr.failed', ...result.error, timestamp: clock() });
        return result;
      }
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: displayWidth, height: displayHeight } });
      const source = sources.find((item) => String(item.display_id || item.id) === String(targetId));
      const thumbnail = source?.thumbnail;
      const size = thumbnail?.getSize?.() || { width: displayWidth, height: displayHeight };
      const scaleX = size.width / displayWidth;
      const scaleY = size.height / displayHeight;
      const crop = {
        x: Math.max(0, Math.floor(normalizedRegion.x * scaleX)),
        y: Math.max(0, Math.floor(normalizedRegion.y * scaleY)),
        width: Math.min(size.width - Math.max(0, Math.floor(normalizedRegion.x * scaleX)), Math.max(1, Math.floor(normalizedRegion.width * scaleX))),
        height: Math.min(size.height - Math.max(0, Math.floor(normalizedRegion.y * scaleY)), Math.max(1, Math.floor(normalizedRegion.height * scaleY))),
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
      const result = { ok: true, text: recognized.text, language: recognized.language, chars: recognized.chars, region: normalizedRegion };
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
  ocrWatch = createOcrWatch({
    timer: options.ocrWatchTimer || globalThis,
    clock,
    run: ({ displayId }) => ocrPrimaryDisplay(displayId, { analyze: false, broadcastResult: false }),
    onEvent: (event) => broadcast(event),
    onChanged: async (result) => {
      broadcast({ type: 'screen-ocr.result', text: result.text, language: result.language, chars: result.chars, automatic: true, timestamp: clock() });
      void analyzeCodingText(result.text, result.language, 'screen-ocr-auto', { replace: true }).catch(() => {});
      return { started: true };
    },
  });
  function analyzeCodingText(text, language, source = 'screen-ocr', { replace = false } = {}) {
    if (replace) codingAbortController?.abort();
    const run = codingQueue.then(async () => {
      const startedAt = clock();
      broadcast({ type: 'coding-answer.started', timestamp: startedAt });
      const controller = new AbortController();
      codingAbortController = controller;
      const selectedKnowledge = knowledgeSelection(text);
      try {
        const activeCoding = coding || localCoding;
        const primaryRun = typeof activeCoding.analyzeStream === 'function'
          ? activeCoding.analyzeStream({
            text,
            language,
            source,
            ...(selectedKnowledge.text ? { knowledgeContext: selectedKnowledge.text } : {}),
            signal: controller.signal,
            onDelta: (delta) => broadcast({ type: 'coding-answer.delta', text: String(delta || ''), timestamp: clock() }),
          })
          : activeCoding.analyze({ text, language, source, signal: controller.signal, ...(selectedKnowledge.text ? { knowledgeContext: selectedKnowledge.text } : {}) });
        const alternateRuns = codingComparators.map(({ model, provider }) => Promise.resolve(provider.analyze({ text, language, source, ...(selectedKnowledge.text ? { knowledgeContext: selectedKnowledge.text } : {}), signal: controller.signal })).then((answer) => ({ model, answer })).catch((error) => ({ model, answer: controller.signal.aborted || error?.name === 'AbortError' ? { ok: false, code: 'CODING_ASSISTANT_CANCELLED', status: 'cancelled' } : { ok: false, code: 'CODING_ASSISTANT_UNAVAILABLE', status: 'unavailable' } })));
        const [primaryResult, ...alternateResults] = await Promise.all([primaryRun, ...alternateRuns]);
        if (controller.signal.aborted) throw Object.assign(new Error('Coding answer generation was cancelled.'), { name: 'AbortError' });
        const normalized = primaryResult?.ok === false ? primaryResult : { ok: true, ...primaryResult };
        const resultTimestamp = clock();
        const result = attachKnowledgeSources({ type: 'coding-answer.result', ...normalized, timestamp: resultTimestamp }, selectedKnowledge.sources);
        broadcast(result);
        const safeCode = typeof normalized?.code === 'string' && /^[A-Z0-9_.-]{1,80}$/.test(normalized.code) ? normalized.code : null;
        persistEvent(normalized?.ok === false
          ? { type: 'coding-answer.failed', code: safeCode || 'CODING_ASSISTANT_UNAVAILABLE', timestamp: resultTimestamp }
          : { type: 'coding-answer.result', ok: true, status: 'ready', source: normalized?.source === 'remote' ? 'remote' : 'local', knowledgeSourceCount: selectedKnowledge.sources.length, timestamp: resultTimestamp });
        if (alternateResults.length) {
          const variants = [{ model: codingModelLabel, ...normalized }, ...alternateResults.map(({ model, answer }) => ({ model, ...(answer?.ok === false ? answer : { ok: true, ...answer }) }))];
          const comparisonTimestamp = clock();
          broadcast(attachKnowledgeSources({ type: 'coding-answer.comparison', variants, timestamp: comparisonTimestamp }, selectedKnowledge.sources));
          persistEvent({ type: 'coding-answer.comparison', variantCount: variants.length, knowledgeSourceCount: selectedKnowledge.sources.length, timestamp: comparisonTimestamp });
        }
        return normalized;
      } catch {
        const failure = controller.signal.aborted
          ? { ok: false, code: 'CODING_ASSISTANT_CANCELLED', status: 'cancelled' }
          : { ok: false, code: 'CODING_ASSISTANT_UNAVAILABLE', status: 'unavailable' };
        const failureTimestamp = clock();
        broadcast({ type: 'coding-answer.failed', ...failure, timestamp: failureTimestamp });
        persistEvent({ type: 'coding-answer.failed', code: failure.code, timestamp: failureTimestamp });
        return failure;
      } finally {
        if (codingAbortController === controller) codingAbortController = null;
      }
    });
    codingQueue = run.catch(() => {});
    return run;
  }
  let ocrShortcutRegistered = false;
  function registerDesktopShortcut(globalShortcut, accelerator, callback) {
    if (shellState.registeredShortcuts.has(accelerator) || typeof globalShortcut?.register !== 'function') return false;
    try {
      const registered = globalShortcut.register(accelerator, callback);
      if (registered) shellState.registeredShortcuts.add(accelerator);
      return registered;
    } catch { return false; }
  }
  function registerScreenOcrShortcut(globalShortcut) {
    if (ocrShortcutRegistered) return false;
    ocrShortcutRegistered = registerDesktopShortcut(globalShortcut, 'CommandOrControl+Shift+O', () => { ocrPrimaryDisplay().catch(() => {}); });
    return ocrShortcutRegistered;
  }
  function unregisterScreenOcrShortcut(globalShortcut) {
    if (!ocrShortcutRegistered) return;
    try { globalShortcut?.unregister?.('CommandOrControl+Shift+O'); } catch {}
    ocrShortcutRegistered = false;
    shellState.registeredShortcuts.delete('CommandOrControl+Shift+O');
  }
  function registerDesktopShortcuts(globalShortcut) {
    registerScreenOcrShortcut(globalShortcut);
    registerDesktopShortcut(globalShortcut, 'CommandOrControl+Shift+H', () => { toggleBossKey(); });
    registerDesktopShortcut(globalShortcut, 'CommandOrControl+Shift+T', () => { setOverlayVisible(!shellState.overlayVisible); });
    publishShellStatus();
    return getShellStatus().shortcuts;
  }
  function unregisterDesktopShortcuts(globalShortcut) {
    for (const accelerator of [...shellState.registeredShortcuts]) {
      try { globalShortcut?.unregister?.(accelerator); } catch {}
      shellState.registeredShortcuts.delete(accelerator);
    }
    ocrShortcutRegistered = false;
    publishShellStatus();
  }
  const modelProfileNames = ['interview', 'coding', 'transcription'];
  function mergeModelProfile(input, current, includeAlternates = false) {
    const incoming = input && typeof input === 'object' && !Array.isArray(input) ? input : {};
    const next = {
      endpoint: incoming.endpoint === undefined ? current.endpoint : incoming.endpoint,
      apiKey: typeof incoming.apiKey === 'string' && incoming.apiKey.trim() ? incoming.apiKey : current.apiKey,
      model: incoming.model === undefined ? current.model : incoming.model,
      protocol: incoming.protocol === undefined ? current.protocol : incoming.protocol,
    };
    if (current.connection && modelProfileFingerprint(next) === modelProfileFingerprint(current)) next.connection = current.connection;
    if (includeAlternates) {
      const alternates = incoming.alternates === undefined ? (current.alternates || []) : incoming.alternates;
      next.alternates = Array.isArray(alternates) ? alternates.map((profile, index) => ({
        ...profile,
        apiKey: typeof profile?.apiKey === 'string' && profile.apiKey.trim() ? profile.apiKey : current.alternates?.[index]?.apiKey || '',
      })) : alternates;
    }
    return next;
  }
  function modelSettingsFromPayload(payload, current) {
    const nextProfiles = Object.fromEntries(modelProfileNames.map((name) => [name, current.profiles[name]]));
    if (payload.profiles !== undefined) {
      for (const name of modelProfileNames) {
        if (Object.hasOwn(payload.profiles, name)) nextProfiles[name] = mergeModelProfile(payload.profiles[name], current.profiles[name], name === 'coding');
      }
    } else if (payload.profile !== undefined) {
      if (!modelProfileNames.includes(payload.profile)) throw new TypeError('Unknown model profile.');
      nextProfiles[payload.profile] = mergeModelProfile(payload, current.profiles[payload.profile], payload.profile === 'coding');
    } else {
      const base = mergeModelProfile(payload, current.profiles.interview);
      nextProfiles.interview = base;
      nextProfiles.coding = mergeModelProfile({ ...base, alternates: payload.alternates }, current.profiles.coding, true);
      nextProfiles.transcription = base;
    }
    return normalizeModelSettings({ profiles: nextProfiles });
  }
  function modelConnectionRecord(profile, result) {
    return {
      state: result?.ok === true ? 'success' : 'failure',
      testedAt: new Date(clock()).toISOString(),
      protocol: result?.protocol || profile.protocol || 'auto',
      ...(Number.isSafeInteger(result?.latencyMs) && result.latencyMs >= 0 ? { latencyMs: result.latencyMs } : {}),
      code: result?.code || (result?.ok === true ? 'MODEL_CONNECTION_OK' : 'MODEL_CONNECTION_FAILED'),
      fingerprint: modelProfileFingerprint(profile),
    };
  }
  function persistModelConnection(profileName, profile, result) {
    if (!savedModelSettings || !modelSettingsStore?.write) return null;
    const savedProfile = savedModelSettings.profiles?.[profileName];
    if (!savedProfile || modelProfileFingerprint(savedProfile) !== modelProfileFingerprint(profile)) return null;
    const next = normalizeModelSettings({ profiles: {
      ...savedModelSettings.profiles,
      [profileName]: { ...savedProfile, connection: modelConnectionRecord(profile, result) },
    } });
    const written = modelSettingsStore.write(next);
    savedModelSettings = written ? normalizeModelSettings(written) : next;
    rebuildModelProviders();
    return publicModelSettings(savedModelSettings).profiles?.[profileName]?.connection || null;
  }
  const handlers = {
    'auth.login': ({ email, password }) => auth.login(email, password),
    'auth.continue-local': () => auth.login('local-dev@example.com', 'local-dev-password'),
    'auth.logout': () => serialize(async () => { await stopSession(); await auth.logout(); return { ok: true }; }),
    'auth.get-session': () => auth.getSession(),
    'settings.get-model': () => publicModelSettings(effectiveModelSettings()),
    'settings.test-model': async (payload) => {
      if (audioBusy()) return { ok: false, error: { code: 'MODEL_SETTINGS_BUSY', message: 'Stop the interview session before testing model settings.' } };
      try {
        const current = effectiveModelSettings();
        const profileName = payload.profile || 'interview';
        if (!modelProfileNames.includes(profileName)) throw new TypeError('Unknown model profile.');
        const settings = modelSettingsFromPayload(payload, current).profiles[profileName];
        const provider = createModelProvider({ ...settings, fetchImpl: options.modelProviderFetch || globalThis.fetch });
        const result = await provider.testConnection();
        const connection = persistModelConnection(profileName, settings, result);
        if (result.ok) return { ...result, ...(connection ? { connection } : {}) };
        return { ok: false, error: { code: result.code, message: result.message } };
      } catch (error) {
        return { ok: false, error: { code: 'INVALID_MODEL_SETTINGS', message: error?.message || 'Model settings are invalid.' } };
      }
    },
    'settings.save-model': (payload) => {
      if (audioBusy()) return { ok: false, error: { code: 'MODEL_SETTINGS_BUSY', message: 'Stop the interview session before changing model settings.' } };
      try {
        const current = effectiveModelSettings();
        const next = modelSettingsFromPayload(payload, current);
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
    'update.check': async () => {
      try { return await updateChecker.check(); } catch (error) { return { ok: false, error: { code: error?.code || 'UPDATE_CHECK_FAILED', message: error?.message || 'Update check failed.' } }; }
    },
    'update.open-download': async ({ url }) => {
      if (!isTrustedUpdateUrl(url)) return { ok: false, error: { code: 'UPDATE_INVALID_URL', message: 'Download URL is not trusted.' } };
      if (typeof electron?.shell?.openExternal !== 'function') return { ok: false, error: { code: 'UPDATE_BROWSER_UNAVAILABLE', message: 'A system browser is unavailable.' } };
      try { await electron.shell.openExternal(url); return { ok: true }; } catch { return { ok: false, error: { code: 'UPDATE_BROWSER_FAILED', message: 'The download link could not be opened.' } }; }
    },
    'privacy.get-status': () => getPrivacyStatus(),
    'privacy.set-shared-stealth': ({ enabled }) => setSharedStealth(enabled),
    'privacy.set-minimize-to-tray': ({ enabled }) => setMinimizeToTray(enabled),
    'privacy.clear-local-data': ({ scope }) => scope === 'all' ? clearLocalData() : ({ ok: false, error: { code: 'INVALID_SCOPE', message: 'Only the all cleanup scope is supported.' } }),
    'window.toggle-boss-key': () => toggleBossKey(),
    'window.show-dashboard': () => showDashboard(),
    'knowledge.list': () => knowledgeSnapshot(),
    'knowledge.import': () => importKnowledgeDocument(),
    'knowledge.delete': ({ id }) => {
      if (!knowledge.deleteDocument(id)) return { ok: false, error: { code: 'KNOWLEDGE_DOCUMENT_NOT_FOUND', message: 'Knowledge document was not found.' } };
      return knowledgeSnapshot();
    },
    'knowledge.search': ({ query, limit }) => ({ ok: true, results: knowledge.search(query, { limit }) }),
    'knowledge.get-settings': () => ({ ok: true, settings: knowledge.getSettings() }),
    'knowledge.set-enabled': ({ enabled }) => ({ ok: true, settings: knowledge.setEnabled(enabled) }),
    'career.get-board': () => ({ ok: true, ...career.snapshot() }),
    'career.add-application': (payload) => { try { career.addApplication(payload); return { ok: true, ...career.snapshot() }; } catch (error) { return { ok: false, error: { code: 'CAREER_INVALID_APPLICATION', message: error?.message || 'Application is invalid.' } }; } },
    'career.update-application': ({ id, ...patch }) => { try { const updated = career.updateApplication(id, patch); return updated ? { ok: true, ...career.snapshot() } : { ok: false, error: { code: 'CAREER_APPLICATION_NOT_FOUND', message: 'Application was not found.' } }; } catch (error) { return { ok: false, error: { code: 'CAREER_INVALID_APPLICATION', message: error?.message || 'Application is invalid.' } }; } },
    'career.delete-application': ({ id }) => career.deleteApplication(id) ? { ok: true, ...career.snapshot() } : { ok: false, error: { code: 'CAREER_APPLICATION_NOT_FOUND', message: 'Application was not found.' } },
    'career.add-offer': (payload) => { try { career.addOffer(payload); return { ok: true, ...career.snapshot() }; } catch (error) { return { ok: false, error: { code: 'CAREER_INVALID_OFFER', message: error?.message || 'Offer is invalid.' } }; } },
    'career.update-offer': ({ id, ...patch }) => { try { const updated = career.updateOffer(id, patch); return updated ? { ok: true, ...career.snapshot() } : { ok: false, error: { code: 'CAREER_OFFER_NOT_FOUND', message: 'Offer was not found.' } }; } catch (error) { return { ok: false, error: { code: 'CAREER_INVALID_OFFER', message: error?.message || 'Offer is invalid.' } }; } },
    'career.delete-offer': ({ id }) => career.deleteOffer(id) ? { ok: true, ...career.snapshot() } : { ok: false, error: { code: 'CAREER_OFFER_NOT_FOUND', message: 'Offer was not found.' } },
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
    'session.review': async ({ id }) => {
      await persistenceQueue;
      let target = session.getSnapshot();
      const token = auth.getSession?.()?.accessToken;
      if (token && typeof sessionApi.list === 'function') {
        try {
          const sessions = await sessionApi.list(token);
          const selected = sessions.find((candidate) => (!id && candidate.id === apiSessionId) || (id && candidate.id === id));
          if (selected) target = selected;
        } catch {}
      }
      if (id && target.id !== id) return { ok: false, error: { code: 'SESSION_NOT_FOUND', message: 'Session was not found.' } };
      return { ok: true, review: buildInterviewReview(target) };
    },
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
    'capability.get-dashboard': async () => ({ ok: true, dashboard: buildCapabilityDashboard(await analysisSessions()) }),
    'resume.optimize': ({ text, targetRole }) => {
      try { return optimizeResume({ text, targetRole }); }
      catch (error) { return { ok: false, error: { code: 'RESUME_OPTIMIZE_FAILED', message: error?.message || 'Resume optimization failed.' } }; }
    },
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
    'capture.get-displays': () => listDisplays(), 'capture.take-screenshot': ({ displayId }) => capture.takeScreenshot(displayId), 'capture.ocr-screen': ({ displayId }) => ocrPrimaryDisplay(displayId), 'capture.ocr-region': ({ displayId, ...region }) => ocrDisplayRegion(region, displayId), 'capture.pick-ocr-region': ({ displayId }) => pickOcrRegion(displayId), 'capture.region-selected': (region) => selectOcrRegion(region), 'capture.region-cancel': () => { closeRegionPicker(); return { ok: true, cancelled: true }; }, 'capture.ocr-watch-start': ({ displayId, intervalMs }) => { const status = ocrWatch.start({ displayId, intervalMs }); void ocrWatch.poll(); return status; }, 'capture.ocr-watch-stop': () => ocrWatch.stop(), 'capture.ocr-watch-status': () => ocrWatch.status(),
    'overlay.set-visible': ({ visible }) => setOverlayVisible(visible),
    'overlay.set-click-through': ({ enabled }) => setOverlayClickThrough(enabled),
    'overlay.set-bounds': (bounds) => { const overlay = windows.overlay; if (!overlay || overlay.isDestroyed?.()) return { ok: false, error: { code: 'OVERLAY_UNAVAILABLE', message: 'Overlay is unavailable' } }; if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0) return { ok: false, error: { code: 'INVALID_BOUNDS', message: 'Invalid overlay bounds' } }; overlay.setBounds(bounds); return { ok: true, bounds: { ...bounds } }; },
    'app.get-version': () => version,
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
    const isRegionPicker = kind === 'region-picker';
    const windowKey = isRegionPicker ? 'regionPicker' : kind;
    const defaults = { width: isOverlay ? 420 : 1120, height: isOverlay ? 240 : 760, show: isRegionPicker || !isOverlay, transparent: isOverlay || isRegionPicker, frame: !(isOverlay || isRegionPicker), alwaysOnTop: isOverlay || isRegionPicker, skipTaskbar: isRegionPicker, resizable: !isRegionPicker, focusable: true, hasShadow: !isRegionPicker };
    const win = new electron.BrowserWindow({ ...defaults, ...windowOptions, webPreferences: { ...(windowOptions.webPreferences || {}), contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, '../preload/index.cjs') }, show: windowOptions.show ?? defaults.show, transparent: windowOptions.transparent ?? defaults.transparent, frame: windowOptions.frame ?? defaults.frame, alwaysOnTop: windowOptions.alwaysOnTop ?? defaults.alwaysOnTop, skipTaskbar: windowOptions.skipTaskbar ?? defaults.skipTaskbar, resizable: windowOptions.resizable ?? defaults.resizable, focusable: windowOptions.focusable ?? defaults.focusable, hasShadow: windowOptions.hasShadow ?? defaults.hasShadow });
    win.webContents?.on?.('will-navigate', (event) => event.preventDefault()); win.webContents?.on?.('will-redirect', (event) => event.preventDefault()); win.webContents?.setWindowOpenHandler?.(() => ({ action: 'deny' }));
    if (!isOverlay && !isRegionPicker) {
      win.on?.('close', (event) => {
        if (!shellState.appQuitting && shellSettings.minimizeToTray && shellState.trayAvailable) {
          event?.preventDefault?.();
          win.hide?.();
          broadcast({ type: 'shell.hidden', reason: 'tray', timestamp: clock() });
        }
      });
    }
    if (!isOverlay && !isRegionPicker) {
      win.webContents?.on?.('did-start-navigation', (_event, _url, isInPlace, isMainFrame) => { if (isMainFrame && !isInPlace) releaseDashboardCapture(); });
      win.webContents?.on?.('render-process-gone', releaseDashboardCapture);
      win.webContents?.on?.('destroyed', releaseDashboardCapture);
    }
    win.on?.('closed', () => { if (windows[windowKey] === win) { shellState.protectedWindows.delete(kind); if (kind === 'dashboard') releaseDashboardCapture(); windows[windowKey] = null; publishShellStatus(); } });
    const loaded = win.loadFile?.(path.join(__dirname, '../renderer', isOverlay ? 'overlay.html' : isRegionPicker ? 'region-picker.html' : 'index.html'));
    loaded?.catch?.(() => { broadcast({ type: 'app.error', message: 'A desktop page could not be loaded.' }); });
    windows[windowKey] = win;
    applySharedStealth(kind, win);
    if (isOverlay) applyOverlayClickThrough();
    if (shellState.bossKeyHidden) win.hide?.();
    publishShellStatus();
    return win;
  }
  function createWindows() { if (!windows.dashboard || windows.dashboard.isDestroyed?.()) createWindow('dashboard'); if (!windows.overlay || windows.overlay.isDestroyed?.()) createWindow('overlay'); return { ...windows }; }
  function registerIpc(ipcMain) {
    ipcMain?.handle?.('local-rebuild:invoke', (event, command, payload) => {
      const trusted = Object.values(windows).some((win) => win && win.webContents === event?.sender);
      if (!trusted || event.senderFrame !== event.sender.mainFrame) return { ok: false, error: { code: 'INVALID_CONTEXT', message: 'Invalid renderer context' } };
      const pickerOnlyCommand = command === 'capture.region-selected' || command === 'capture.region-cancel';
      if (pickerOnlyCommand && (event.sender !== windows.regionPicker?.webContents || event.sender.getURL() !== regionPickerUrl)) return { ok: false, error: { code: 'INVALID_CONTEXT', message: 'Invalid renderer context' } };
      const dashboardOnlyCommand = typeof command === 'string' && (command.startsWith('audio.microphone-') || command.startsWith('audio.system-') || command.startsWith('knowledge.') || command.startsWith('career.') || command.startsWith('update.') || command === 'audio.use-microphone' || command === 'audio.use-system' || command === 'audio.get-system-capabilities' || command === 'capture.ocr-screen' || command === 'capture.ocr-region' || command === 'capture.pick-ocr-region' || command.startsWith('capture.ocr-watch-') || command === 'coding.analyze-text' || command === 'coding.cancel' || command === 'session.review' || command === 'capability.get-dashboard' || command === 'resume.optimize' || command.startsWith('privacy.') || command.startsWith('window.') || (['microphone', 'system'].includes(selectedAudio.source) && ['session.start', 'session.resume'].includes(command)));
      if (dashboardOnlyCommand && (event.sender !== windows.dashboard?.webContents || event.sender.getURL() !== dashboardUrl)) return { ok: false, error: { code: 'INVALID_CONTEXT', message: 'Invalid renderer context' } };
      return router.dispatch(command, payload, { source: 'renderer', windowId: event.sender.id });
    });
  }
  let shutdownPromise;
  const shutdown = () => {
    shutdownPromise ||= serialize(async () => { unregisterDesktopShortcuts(electron?.globalShortcut); unregisterDisplayListeners(); closeRegionPicker(); await stopSession(); audio.stop(); transcription.stop(); await asrSupervisor?.stop?.(); await suggestionQueue; await codingQueue; await persistenceQueue; await stopApi(); });
    return shutdownPromise;
  };
  return { localApi, sessionApi, ensureApiStarted, getApiAddress: () => localApi.address(), stopApi, shutdown, flushSessionEvents: () => persistenceQueue, get offline() { return offline; }, setOfflineMode: () => { offline = true; }, auth, session, get audio() { return audio; }, capture, systemAudio, screenOcr, transcription, asrSupervisor, knowledge, career, get suggestions() { return suggestions; }, get coding() { return coding; }, modelSettingsStore, shellSettingsStore, router, handlers, windows, createWindow, createWindows, registerIpc, registerMediaPermissions, registerDisplayListeners, registerScreenOcrShortcut, unregisterScreenOcrShortcut, registerDesktopShortcuts, unregisterDesktopShortcuts, getShellStatus, setSharedStealth, setMinimizeToTray, setOverlayClickThrough, setTrayAvailable, setAppQuitting, toggleBossKey, showDashboard, setOverlayVisible, ocrPrimaryDisplay, ocrWatch, emit };
}

function createDesktopTray(electron, deps, requestQuit) {
  if (typeof electron?.Tray !== 'function') return null;
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect x="1" y="1" width="14" height="14" rx="3" fill="#78a6ff"/><path d="M4 5h8v2H4zm0 4h5v2H4z" fill="#0d121c"/></svg>';
  let icon = null;
  try { icon = electron.nativeImage?.createFromDataURL?.(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`); } catch {}
  try { if (!icon || icon.isEmpty?.()) icon = electron.nativeImage?.createEmpty?.(); } catch {}
  if (!icon) return null;
  const tray = new electron.Tray(icon);
  tray.setToolTip?.('InterviewCoder Local Rebuild');
  const refreshMenu = () => {
    const status = deps.getShellStatus();
    const menu = electron.Menu?.buildFromTemplate?.([
      { label: 'Show dashboard', click: () => deps.showDashboard() },
      { label: status.bossKeyHidden ? 'Show windows' : 'Hide windows (Boss Key)', click: () => { deps.toggleBossKey(); refreshMenu(); } },
      { label: status.overlayVisible ? 'Hide overlay' : 'Show overlay', click: () => { deps.setOverlayVisible(!status.overlayVisible); refreshMenu(); } },
      { type: 'separator' },
      { label: 'Hide from screen sharing', type: 'checkbox', checked: status.sharedStealth, enabled: status.sharedStealthSupported, click: (item) => { deps.setSharedStealth(item.checked); refreshMenu(); } },
      { label: 'Overlay click-through', type: 'checkbox', checked: status.overlayClickThrough, click: (item) => { deps.setOverlayClickThrough(item.checked); refreshMenu(); } },
      { type: 'separator' },
      { label: 'Quit InterviewCoder', click: requestQuit },
    ]);
    if (menu) tray.setContextMenu?.(menu);
  };
  tray.on?.('click', () => deps.showDashboard());
  refreshMenu();
  return { tray, refreshMenu };
}

function runElectronApp(electron) {
  const { app, ipcMain, screen, desktopCapturer } = electron;
  const userData = app.getPath('userData');
  const deps = createAppDependencies({ electron, screen, desktopCapturer, deferDisplayListeners: true, platform: process.platform, localApi: electron.__localApi, storePath: path.join(userData, 'local-rebuild-auth.json'), sessionStorePath: path.join(userData, 'local-rebuild-sessions.json'), settingsPath: path.join(userData, 'local-rebuild-model-settings.json'), knowledgePath: path.join(userData, 'local-rebuild-knowledge.json'), careerPath: path.join(userData, 'local-rebuild-career.json'), shellSettingsPath: path.join(userData, 'local-rebuild-desktop-shell.json') });
  deps.registerIpc(ipcMain);
  let quitting = false;
  let trayState = null;
  const requestQuit = () => app.quit();
  app.whenReady().then(async () => {
    deps.registerMediaPermissions();
    deps.registerDisplayListeners();
    trayState = createDesktopTray(electron, deps, requestQuit);
    deps.setTrayAvailable(Boolean(trayState));
    deps.registerDesktopShortcuts(electron.globalShortcut);
    try { await deps.ensureApiStarted(); } catch { deps.setOfflineMode(); }
    deps.createWindows();
  });
  app.on('before-quit', (event) => {
    if (quitting) return;
    event.preventDefault(); quitting = true; deps.setAppQuitting(true);
    deps.shutdown().finally(() => { trayState?.tray?.destroy?.(); app.quit(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin' && !deps.getShellStatus().trayAvailable) app.quit(); });
  app.on('activate', () => { deps.createWindows(); deps.showDashboard(); });
  return deps;
}
if (process.versions?.electron && process.type === 'browser') { try { runElectronApp(require('electron')); } catch (error) { console.error('Unable to start local rebuild:', error.message); } }
module.exports = { createAppDependencies, createDesktopTray, runElectronApp };
