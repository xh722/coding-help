'use strict';

const crypto = require('node:crypto');

const DEFAULT_INTERVAL_MS = 3000;
const MIN_INTERVAL_MS = 1000;
const MAX_INTERVAL_MS = 30000;
const MAX_TEXT_CHARS = 32768;

function normalizeOcrText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT_CHARS);
}

function fingerprintOcrText(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function normalizeInterval(value, fallback = DEFAULT_INTERVAL_MS) {
  const intervalMs = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(intervalMs) || intervalMs < MIN_INTERVAL_MS || intervalMs > MAX_INTERVAL_MS) {
    throw new RangeError(`intervalMs must be between ${MIN_INTERVAL_MS} and ${MAX_INTERVAL_MS}`);
  }
  return intervalMs;
}

function createOcrWatch({
  run,
  onChanged = async () => {},
  onEvent = () => {},
  timer = globalThis,
  clock = () => Date.now(),
  defaultIntervalMs = DEFAULT_INTERVAL_MS,
} = {}) {
  if (typeof run !== 'function') throw new TypeError('run function is required');
  if (typeof onChanged !== 'function') throw new TypeError('onChanged must be a function');
  if (typeof onEvent !== 'function') throw new TypeError('onEvent must be a function');
  if (!timer || typeof timer.setTimeout !== 'function' || typeof timer.clearTimeout !== 'function') throw new TypeError('timer must provide setTimeout and clearTimeout');
  const initialIntervalMs = normalizeInterval(defaultIntervalMs);
  const state = {
    running: false,
    inFlight: false,
    displayId: null,
    intervalMs: initialIntervalMs,
    lastFingerprint: null,
    lastText: '',
    timerId: null,
    generation: 0,
  };

  function status() {
    return {
      running: state.running,
      inFlight: state.inFlight,
      displayId: state.displayId,
      intervalMs: state.intervalMs,
      hasLastText: Boolean(state.lastText),
    };
  }

  function publish(type, fields = {}) {
    try { onEvent({ type, ...fields, timestamp: clock() }); } catch {}
  }

  function clearScheduled() {
    if (state.timerId === null) return;
    try { timer.clearTimeout(state.timerId); } catch {}
    state.timerId = null;
  }

  function schedule(generation) {
    if (!state.running || generation !== state.generation) return;
    clearScheduled();
    state.timerId = timer.setTimeout(() => {
      state.timerId = null;
      void poll();
    }, state.intervalMs);
  }

  async function poll() {
    if (!state.running) return { ok: false, code: 'OCR_WATCH_INACTIVE' };
    if (state.inFlight) return { ok: false, code: 'OCR_WATCH_BUSY' };
    const generation = state.generation;
    state.inFlight = true;
    publish('ocr-watch.polling', { displayId: state.displayId });
    try {
      const result = await run({ displayId: state.displayId });
      if (!state.running || generation !== state.generation) return { ok: false, code: 'OCR_WATCH_CANCELLED' };
      if (!result?.ok) {
        publish('ocr-watch.failed', { displayId: state.displayId, code: result?.error?.code || result?.code || 'OCR_UNAVAILABLE' });
        return result || { ok: false, code: 'OCR_UNAVAILABLE' };
      }
      const text = normalizeOcrText(result.text);
      const fingerprint = fingerprintOcrText(text);
      if (!text) {
        publish('ocr-watch.empty', { displayId: state.displayId });
        return { ok: true, changed: false, text, fingerprint };
      }
      const changed = fingerprint !== state.lastFingerprint;
      state.lastFingerprint = fingerprint;
      state.lastText = text;
      if (!changed) {
        publish('ocr-watch.unchanged', { displayId: state.displayId, chars: text.length });
        return { ok: true, changed: false, text, fingerprint };
      }
      publish('ocr-watch.changed', { displayId: state.displayId, chars: text.length });
      await onChanged({ ...result, text, chars: text.length, fingerprint, displayId: state.displayId });
      return { ok: true, changed: true, text, fingerprint };
    } catch {
      if (state.running && generation === state.generation) publish('ocr-watch.failed', { displayId: state.displayId, code: 'OCR_WATCH_FAILED' });
      return { ok: false, code: 'OCR_WATCH_FAILED' };
    } finally {
      state.inFlight = false;
      schedule(generation);
    }
  }

  function start({ displayId = null, intervalMs } = {}) {
    const nextIntervalMs = normalizeInterval(intervalMs, initialIntervalMs);
    clearScheduled();
    state.generation += 1;
    state.running = true;
    state.inFlight = false;
    state.displayId = displayId === undefined || displayId === null || displayId === '' ? null : String(displayId);
    state.intervalMs = nextIntervalMs;
    state.lastFingerprint = null;
    state.lastText = '';
    publish('ocr-watch.started', { displayId: state.displayId, intervalMs: state.intervalMs });
    return status();
  }

  function stop() {
    clearScheduled();
    state.generation += 1;
    state.running = false;
    state.inFlight = false;
    publish('ocr-watch.stopped', { displayId: state.displayId });
    return status();
  }

  return { start, stop, poll, status };
}

module.exports = {
  createOcrWatch,
  normalizeOcrText,
  fingerprintOcrText,
  DEFAULT_INTERVAL_MS,
  MIN_INTERVAL_MS,
  MAX_INTERVAL_MS,
  MAX_TEXT_CHARS,
};
