'use strict';

const COMMANDS = Object.freeze([
  'auth.login', 'auth.logout', 'auth.get-session',
  'settings.get-model', 'settings.test-model', 'settings.save-model', 'settings.clear-model',
  'session.start', 'session.pause', 'session.resume', 'session.stop', 'session.get-current', 'session.list', 'session.delete', 'session.export', 'session.import',
  'knowledge.list', 'knowledge.import', 'knowledge.delete', 'knowledge.search', 'knowledge.get-settings', 'knowledge.set-enabled',
  'interview.suggest', 'suggestion.cancel',
  'capture.get-displays', 'capture.take-screenshot', 'capture.ocr-screen', 'capture.ocr-region',
  'coding.analyze-text', 'coding.cancel',
  'audio.select-file', 'audio.use-demo', 'audio.get-status', 'audio.use-microphone', 'audio.use-system',
  'audio.microphone-ready', 'audio.microphone-chunk', 'audio.microphone-failed', 'audio.system-ready', 'audio.system-chunk', 'audio.system-failed', 'audio.get-system-capabilities',
  'overlay.set-visible', 'overlay.set-bounds', 'capabilities.get', 'app.get-version',
]);

const schemas = {
  'auth.login': { required: ['email', 'password'], fields: { email: 'string', password: 'string' } },
  'auth.logout': { required: [], fields: {} },
  'auth.get-session': { required: [], fields: {} },
  'settings.get-model': { required: [], fields: {} },
  'settings.test-model': { required: ['endpoint', 'model'], fields: { endpoint: 'string', apiKey: 'string', model: 'string', protocol: 'string' } },
  'settings.save-model': { required: [], fields: { endpoint: 'string', apiKey: 'string', model: 'string', protocol: 'string' } },
  'settings.clear-model': { required: [], fields: {} },
  'session.start': { required: ['title'], fields: { title: 'string', language: 'string', notes: 'string' } },
  'session.pause': { required: [], fields: {} },
  'session.resume': { required: [], fields: {} },
  'session.stop': { required: [], fields: {} },
  'session.get-current': { required: [], fields: {} },
  'session.list': { required: [], fields: {} },
  'session.delete': { required: ['id'], fields: { id: 'string' } },
  'session.export': { required: [], fields: {} },
  'session.import': { required: [], fields: {} },
  'knowledge.list': { required: [], fields: {} },
  'knowledge.import': { required: [], fields: {} },
  'knowledge.delete': { required: ['id'], fields: { id: 'string' } },
  'knowledge.search': { required: ['query'], fields: { query: 'string', limit: 'number' } },
  'knowledge.get-settings': { required: [], fields: {} },
  'knowledge.set-enabled': { required: ['enabled'], fields: { enabled: 'boolean' } },
  'interview.suggest': { required: ['text'], fields: { text: 'string', language: 'string' } },
  'suggestion.cancel': { required: [], fields: {} },
  'audio.select-file': { required: [], fields: {} },
  'audio.use-demo': { required: [], fields: {} },
  'audio.get-status': { required: [], fields: {} },
  'audio.use-microphone': { required: [], fields: {} },
  'audio.use-system': { required: [], fields: {} },
  'audio.microphone-ready': { required: ['captureId', 'sampleRate', 'channels'], fields: { captureId: 'string', sampleRate: 'number', channels: 'number' } },
  'audio.microphone-chunk': { required: ['captureId', 'sequence', 'data'], fields: { captureId: 'string', sequence: 'number', data: 'pcm' } },
  'audio.microphone-failed': { required: ['captureId', 'code'], fields: { captureId: 'string', code: 'string' } },
  'audio.system-ready': { required: ['captureId', 'sampleRate', 'channels'], fields: { captureId: 'string', sampleRate: 'number', channels: 'number' } },
  'audio.system-chunk': { required: ['captureId', 'sequence', 'data'], fields: { captureId: 'string', sequence: 'number', data: 'pcm' } },
  'audio.system-failed': { required: ['captureId', 'code'], fields: { captureId: 'string', code: 'string' } },
  'audio.get-system-capabilities': { required: [], fields: {} },
  'capture.get-displays': { required: [], fields: {} },
  'capture.take-screenshot': { required: [], fields: { displayId: 'string' } },
  'capture.ocr-screen': { required: [], fields: {} },
  'capture.ocr-region': { required: ['x', 'y', 'width', 'height'], fields: { x: 'number', y: 'number', width: 'number', height: 'number' } },
  'coding.analyze-text': { required: ['text'], fields: { text: 'string', language: 'string' } },
  'coding.cancel': { required: [], fields: {} },
  'overlay.set-visible': { required: ['visible'], fields: { visible: 'boolean' } },
  'overlay.set-bounds': { required: ['x', 'y', 'width', 'height'], fields: { x: 'number', y: 'number', width: 'number', height: 'number' } },
  'capabilities.get': { required: [], fields: { deep: 'boolean' } },
  'app.get-version': { required: [], fields: {} },
};
const SCHEMAS = Object.freeze(Object.fromEntries(Object.entries(schemas).map(([name, schema]) => [
  name, Object.freeze({ required: Object.freeze([...schema.required]), fields: Object.freeze({ ...schema.fields }) }),
])));

class IpcError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'IpcError';
    this.code = code;
    this.error = { code, message };
  }
}

function validateCommand(name, payload) {
  const schema = Object.hasOwn(schemas, name) ? schemas[name] : null;
  if (!schema) return { ok: false, error: `Unknown command: ${name}` };
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'Payload must be an object' };
  }
  for (const key of Object.keys(payload)) {
    if (!Object.prototype.hasOwnProperty.call(schema.fields, key)) return { ok: false, error: `Unknown payload field: ${key}` };
    const type = schema.fields[key];
    const value = payload[key];
    const valid = type === 'pcm' ? value instanceof Uint8Array && value.byteLength > 0 && value.byteLength <= 16384 && value.byteLength % 2 === 0 : typeof value === type && (type !== 'number' || Number.isFinite(value));
    if (!valid) {
      return { ok: false, error: `${key} must be a ${type}` };
    }
  }
  for (const key of schema.required) {
    if (!Object.prototype.hasOwnProperty.call(payload, key)) return { ok: false, error: `Missing required field: ${key}` };
  }
  if (name === 'knowledge.search' && !payload.query.trim()) return { ok: false, error: 'query must not be empty' };
  if (name === 'knowledge.delete' && !payload.id.trim()) return { ok: false, error: 'id must not be empty' };
  if (name === 'interview.suggest' && (!payload.text.trim() || payload.text.length > 8000)) return { ok: false, error: 'text must contain 1 to 8000 characters' };
  if (name === 'capture.ocr-region' && (payload.x < 0 || payload.y < 0 || payload.width <= 0 || payload.height <= 0 || payload.x > 10000 || payload.y > 10000 || payload.width > 10000 || payload.height > 10000)) return { ok: false, error: 'region must be a positive bounded rectangle' };
  if (name === 'coding.analyze-text' && (!payload.text.trim() || payload.text.length > 32768)) return { ok: false, error: 'text must contain 1 to 32768 characters' };
  return { ok: true, value: { ...payload } };
}

function createIpcRouter(handlers = {}) {
  return {
    async dispatch(name, payload = {}, context = {}) {
      if (!Object.hasOwn(schemas, name)) throw new IpcError('UNKNOWN_COMMAND', 'Unknown command');
      const safeContext = context && typeof context === 'object' ? context : {};
      if (safeContext.source !== 'renderer' ||
          (typeof safeContext.windowId !== 'string' && typeof safeContext.windowId !== 'number') ||
          (typeof safeContext.windowId === 'string' && safeContext.windowId.trim() === '') ||
          (typeof safeContext.windowId === 'number' && !Number.isFinite(safeContext.windowId))) {
        return { ok: false, error: { code: 'INVALID_CONTEXT', message: 'Invalid renderer context' } };
      }
      const validation = validateCommand(name, payload);
      if (!validation.ok) return { ok: false, error: { code: 'INVALID_PAYLOAD', message: validation.error } };
      const handler = handlers[name];
      if (typeof handler !== 'function') return { ok: false, error: { code: 'NOT_IMPLEMENTED', message: 'Command is unavailable' } };
      try {
        const result = await handler(validation.value, { source: safeContext.source, windowId: safeContext.windowId });
        if (result && result.ok === false) {
          const code = typeof result.error?.code === 'string' ? result.error.code : 'HANDLER_ERROR';
          const rawMessage = typeof result.error?.message === 'string' ? result.error.message : '';
          const sensitive = /(token|password|secret|authorization|bearer|stack)/i.test(rawMessage) ||
            Object.keys(result.error || {}).some((key) => /token|password|secret|stack|authorization/i.test(key));
          return { ok: false, error: { code, message: sensitive ? 'Request failed' : (rawMessage || 'Request failed') } };
        }
        return result;
      } catch {
        return { ok: false, error: { code: 'HANDLER_ERROR', message: 'Request failed' } };
      }
    },
  };
}

module.exports = { COMMANDS, SCHEMAS, validateCommand, createIpcRouter };
