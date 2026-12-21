// strict mode entry point
'use strict';

const SCHEMAS = Object.freeze({
  'auth.login': { required: ['email', 'password'], fields: { email: 'string', password: 'string' } }, 'auth.continue-local': { required: [], fields: {} },
  'auth.logout': { required: [], fields: {} }, 'auth.get-session': { required: [], fields: {} },
  'settings.get-model': { required: [], fields: {} }, 'settings.test-model': { required: [], fields: { endpoint: 'string', apiKey: 'string', model: 'string', protocol: 'string', alternates: 'array', profile: 'string', profiles: 'object' } }, 'settings.save-model': { required: [], fields: { endpoint: 'string', apiKey: 'string', model: 'string', protocol: 'string', alternates: 'array', profile: 'string', profiles: 'object' } }, 'settings.clear-model': { required: [], fields: {} },
  'session.start': { required: ['title'], fields: { title: 'string', language: 'string', notes: 'string' } }, 'capability.get-dashboard': { required: [], fields: {} }, 'resume.optimize': { required: ['text'], fields: { text: 'string', targetRole: 'string' } },
  'session.pause': { required: [], fields: {} }, 'session.resume': { required: [], fields: {} }, 'session.stop': { required: [], fields: {} }, 'session.get-current': { required: [], fields: {} }, 'session.list': { required: [], fields: {} }, 'session.review': { required: [], fields: { id: 'string' } }, 'session.delete': { required: ['id'], fields: { id: 'string' } }, 'session.export': { required: [], fields: {} }, 'session.import': { required: [], fields: {} },
  'knowledge.list': { required: [], fields: {} }, 'knowledge.import': { required: [], fields: {} }, 'knowledge.delete': { required: ['id'], fields: { id: 'string' } }, 'knowledge.search': { required: ['query'], fields: { query: 'string', limit: 'number' } }, 'knowledge.get-settings': { required: [], fields: {} }, 'knowledge.set-enabled': { required: ['enabled'], fields: { enabled: 'boolean' } },
  'career.get-board': { required: [], fields: {} }, 'career.add-application': { required: ['company', 'role'], fields: { company: 'string', role: 'string', status: 'string', stage: 'string', url: 'string', nextAction: 'string', nextActionAt: 'string', notes: 'string' } }, 'career.update-application': { required: ['id'], fields: { id: 'string', company: 'string', role: 'string', status: 'string', stage: 'string', url: 'string', nextAction: 'string', nextActionAt: 'string', notes: 'string' } }, 'career.delete-application': { required: ['id'], fields: { id: 'string' } }, 'career.add-offer': { required: ['company', 'role'], fields: { applicationId: 'string', company: 'string', role: 'string', compensation: 'string', location: 'string', deadline: 'string', status: 'string', notes: 'string' } }, 'career.update-offer': { required: ['id'], fields: { id: 'string', applicationId: 'string', company: 'string', role: 'string', compensation: 'string', location: 'string', deadline: 'string', status: 'string', notes: 'string' } }, 'career.delete-offer': { required: ['id'], fields: { id: 'string' } },
  'interview.suggest': { required: ['text'], fields: { text: 'string', language: 'string' } }, 'suggestion.cancel': { required: [], fields: {} },
  'capture.get-displays': { required: [], fields: {} }, 'capture.take-screenshot': { required: [], fields: { displayId: 'string' } }, 'capture.ocr-screen': { required: [], fields: { displayId: 'string' } }, 'capture.ocr-region': { required: ['x', 'y', 'width', 'height'], fields: { x: 'number', y: 'number', width: 'number', height: 'number', displayId: 'string' } }, 'capture.pick-ocr-region': { required: [], fields: { displayId: 'string' } }, 'capture.region-selected': { required: ['x', 'y', 'width', 'height'], fields: { x: 'number', y: 'number', width: 'number', height: 'number', displayId: 'string' } }, 'capture.region-cancel': { required: [], fields: {} }, 'capture.ocr-watch-start': { required: [], fields: { displayId: 'string', intervalMs: 'number' } }, 'capture.ocr-watch-stop': { required: [], fields: {} }, 'capture.ocr-watch-status': { required: [], fields: {} },
  'coding.analyze-text': { required: ['text'], fields: { text: 'string', language: 'string' } }, 'coding.cancel': { required: [], fields: {} },
  'audio.select-file': { required: [], fields: {} }, 'audio.use-demo': { required: [], fields: {} }, 'audio.get-status': { required: [], fields: {} },
  'audio.use-microphone': { required: [], fields: {} }, 'audio.use-system': { required: [], fields: {} },
  'audio.microphone-ready': { required: ['captureId', 'sampleRate', 'channels'], fields: { captureId: 'string', sampleRate: 'number', channels: 'number' } },
  'audio.microphone-chunk': { required: ['captureId', 'sequence', 'data'], fields: { captureId: 'string', sequence: 'number', data: 'pcm' } },
  'audio.microphone-failed': { required: ['captureId', 'code'], fields: { captureId: 'string', code: 'string' } },
  'audio.system-ready': { required: ['captureId', 'sampleRate', 'channels'], fields: { captureId: 'string', sampleRate: 'number', channels: 'number' } },
  'audio.system-chunk': { required: ['captureId', 'sequence', 'data'], fields: { captureId: 'string', sequence: 'number', data: 'pcm' } },
  'audio.system-failed': { required: ['captureId', 'code'], fields: { captureId: 'string', code: 'string' } },
  'audio.get-system-capabilities': { required: [], fields: {} },
  'overlay.set-visible': { required: ['visible'], fields: { visible: 'boolean' } }, 'overlay.set-bounds': { required: ['x', 'y', 'width', 'height'], fields: { x: 'number', y: 'number', width: 'number', height: 'number' } }, 'overlay.set-click-through': { required: ['enabled'], fields: { enabled: 'boolean' } }, 'privacy.get-status': { required: [], fields: {} }, 'privacy.set-shared-stealth': { required: ['enabled'], fields: { enabled: 'boolean' } }, 'privacy.set-minimize-to-tray': { required: ['enabled'], fields: { enabled: 'boolean' } }, 'privacy.clear-local-data': { required: ['scope'], fields: { scope: 'string' } }, 'window.toggle-boss-key': { required: [], fields: {} }, 'window.show-dashboard': { required: [], fields: {} }, 'capabilities.get': { required: [], fields: { deep: 'boolean' } }, 'app.get-version': { required: [], fields: {} },
});
function validateCommand(name, payload) {
  const schema = Object.hasOwn(SCHEMAS, name) ? SCHEMAS[name] : null; if (!schema) return { ok: false, error: `Unknown command: ${name}` };
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return { ok: false, error: 'Payload must be an object' };
  for (const key of Object.keys(payload)) {
    if (!Object.hasOwn(schema.fields, key)) return { ok: false, error: `Unknown payload field: ${key}` };
    const type = schema.fields[key]; const value = payload[key];
    const valid = type === 'pcm' ? value instanceof Uint8Array && value.byteLength > 0 && value.byteLength <= 16384 && value.byteLength % 2 === 0 : type === 'array' ? Array.isArray(value) : type === 'object' ? Boolean(value) && typeof value === 'object' && !Array.isArray(value) : typeof value === type && (type !== 'number' || Number.isFinite(value));
    if (!valid) return { ok: false, error: `${key} must be a ${type}` };
  }
  for (const key of schema.required) if (!Object.prototype.hasOwnProperty.call(payload, key)) return { ok: false, error: `Missing required field: ${key}` };
  if (name === 'knowledge.search' && !payload.query.trim()) return { ok: false, error: 'query must not be empty' };
  if (name === 'knowledge.delete' && !payload.id.trim()) return { ok: false, error: 'id must not be empty' };
  if (name === 'interview.suggest' && (!payload.text.trim() || payload.text.length > 8000)) return { ok: false, error: 'text must contain 1 to 8000 characters' };
  if (['capture.ocr-region', 'capture.region-selected'].includes(name) && (payload.x < 0 || payload.y < 0 || payload.width <= 0 || payload.height <= 0 || payload.x > 10000 || payload.y > 10000 || payload.width > 10000 || payload.height > 10000)) return { ok: false, error: 'region must be a positive bounded rectangle' };
  if (name === 'coding.analyze-text' && (!payload.text.trim() || payload.text.length > 32768)) return { ok: false, error: 'text must contain 1 to 32768 characters' };
  if (name === 'resume.optimize' && (!payload.text.trim() || payload.text.length > 30000)) return { ok: false, error: 'text must contain 1 to 30000 characters' };
  return { ok: true, value: { ...payload } };
}

function installBridge({ contextBridge, ipcRenderer }) {
  if (!contextBridge || typeof contextBridge.exposeInMainWorld !== 'function') throw new TypeError('contextBridge is required');
  if (!ipcRenderer || typeof ipcRenderer.invoke !== 'function' || typeof ipcRenderer.on !== 'function') throw new TypeError('ipcRenderer is required');

  const callbacks = new Map();
  const eventChannel = 'local-rebuild:event';

  function invoke(command, payload = {}) {
    const validation = validateCommand(command, payload);
    if (!validation.ok) return Promise.reject(new Error(validation.error));
    return ipcRenderer.invoke('local-rebuild:invoke', command, validation.value);
  }

  function onEvent(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener must be a function');
    if (callbacks.has(listener)) throw new Error('listener already registered');
    const wrapped = (_event, payload) => listener(payload);
    callbacks.set(listener, wrapped);
    ipcRenderer.on(eventChannel, wrapped);
    return () => removeEventListener(listener);
  }

  function removeEventListener(listener) {
    const wrapped = callbacks.get(listener);
    if (!wrapped) return;
    ipcRenderer.removeListener?.(eventChannel, wrapped);
    callbacks.delete(listener);
  }

  const api = Object.freeze({ invoke, onEvent, removeEventListener });
  contextBridge.exposeInMainWorld('localRebuild', api);
  return api;
}

try {
  // Electron supplies this module; Node tests use installBridge with fakes.
  const electron = require('electron');
  if (electron?.contextBridge && electron?.ipcRenderer) installBridge(electron);
} catch {
  // Electron is an optional dev dependency for Node-only tests.
}

module.exports = { installBridge };
