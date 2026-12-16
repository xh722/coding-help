'use strict';

const { randomUUID } = require('node:crypto');

const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
const MAX_CHUNKS = 65536;
const MAX_RESPONSE_BYTES = 256 * 1024;
const MAX_TEXT_LENGTH = 20000;
const MAX_AGGREGATE_TEXT_LENGTH = 100000;
const MAX_DEDUPLICATION_CHARS = 512;
const DEFAULT_SEGMENT_DURATION_MS = 5000;
const DEFAULT_OVERLAP_DURATION_MS = 500;
const DEFAULT_MAX_PENDING_SEGMENTS = 3;
const MESSAGES = Object.freeze({
  TRANSCRIPTION_UNAVAILABLE: 'The local transcription service could not process the audio.',
  TRANSCRIPTION_TIMEOUT: 'The local transcription service timed out.',
  TRANSCRIPTION_BACKPRESSURE: 'The local transcription service could not keep up with the audio stream.',
  TRANSCRIPTION_PAYLOAD_TOO_LARGE: 'This audio segment is too large for the local transcription service.',
  TRANSCRIPTION_INVALID_FORMAT: 'The audio format is not supported by the local transcription service.',
  TRANSCRIPTION_BAD_RESPONSE: 'The local transcription service returned an invalid response.',
});

function isLoopbackEndpoint(endpoint) {
  let url;
  try { url = new URL(endpoint); } catch { throw new TypeError('Transcription endpoint must be a valid loopback URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash) throw new TypeError('Transcription endpoint must be a credential-free loopback URL without query or fragment.');
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!['localhost', '127.0.0.1', '::1'].includes(host)) throw new TypeError('Transcription endpoint must use a loopback host.');
  if (host === 'localhost') url.hostname = '127.0.0.1';
  return url;
}

function validFormat(format = {}) {
  return Number.isInteger(format.sampleRate) && format.sampleRate > 0 && format.sampleRate <= 384000
    && Number.isInteger(format.channels) && format.channels > 0 && format.channels <= 32
    && [8, 16, 24, 32].includes(format.bitsPerSample)
    && (!format.format || format.format === (format.bitsPerSample === 8 ? 'pcm_u8' : `pcm_s${format.bitsPerSample}le`));
}

function createWav(data, format) {
  const blockAlign = format.channels * format.bitsPerSample / 8;
  if (!validFormat(format) || data.length % blockAlign !== 0) throw new TypeError('Invalid PCM format.');
  const padding = Buffer.alloc(data.length % 2);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length + padding.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20);
  header.writeUInt16LE(format.channels, 22); header.writeUInt32LE(format.sampleRate, 24);
  header.writeUInt32LE(format.sampleRate * blockAlign, 28); header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(format.bitsPerSample, 34); header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data, padding]);
}

function badResponse(message = 'Invalid transcription response.') {
  return Object.assign(new Error(message), { code: 'TRANSCRIPTION_BAD_RESPONSE' });
}

function mergeTranscript(current, fragment) {
  const existing = String(current || '').trim().replace(/\s+/g, ' ');
  const incoming = String(fragment || '').trim().replace(/\s+/g, ' ');
  if (!existing) return incoming;
  if (!incoming) return existing;
  const left = existing.toLowerCase();
  const right = incoming.toLowerCase();
  const limit = Math.min(left.length, right.length, MAX_DEDUPLICATION_CHARS);
  for (let overlap = limit; overlap >= 2; overlap--) {
    if (left.endsWith(right.slice(0, overlap))) return `${existing}${incoming.slice(overlap)}`;
  }
  const cjkBoundary = /[\u3400-\u9fff]$/u.test(existing) && /^[\u3400-\u9fff]/u.test(incoming);
  return `${existing}${cjkBoundary ? '' : ' '}${incoming}`;
}

function durationBytes(format, durationMs) {
  const blockAlign = format.channels * format.bitsPerSample / 8;
  const raw = format.sampleRate * blockAlign * durationMs / 1000;
  return Math.max(blockAlign, Math.floor(raw / blockAlign) * blockAlign);
}

function takeBuffered(run, count) {
  const joined = Buffer.concat(run.parts, run.bufferedBytes);
  const selected = Buffer.from(joined.subarray(0, count));
  const remainder = joined.subarray(count);
  run.parts = remainder.length ? [Buffer.from(remainder)] : [];
  run.bufferedBytes -= selected.length;
  return selected;
}

async function readBoundedJson(response) {
  const decoder = new TextDecoder();
  let total = 0;
  const parts = [];
  const append = (value) => {
    const length = typeof value === 'string' ? Buffer.byteLength(value, 'utf8') : Number(value?.byteLength);
    if (!Number.isSafeInteger(length) || length < 0 || total + length > MAX_RESPONSE_BYTES) throw badResponse('Transcription response is too large.');
    const chunk = Buffer.from(value);
    total += length;
    parts.push(chunk);
  };
  if (response?.body?.getReader) {
    const reader = response.body.getReader();
    try {
      for (;;) {
        const next = await reader.read();
        if (next.done) break;
        append(next.value);
      }
    } catch (error) {
      try { await reader.cancel?.(); } catch {}
      if (error?.code === 'TRANSCRIPTION_BAD_RESPONSE') throw error;
      throw badResponse();
    }
    try { return JSON.parse(decoder.decode(Buffer.concat(parts))); } catch { throw badResponse(); }
  }
  throw badResponse('Transcription response body is unavailable.');
}

function createLocalHttpTranscriptionProvider({
  endpoint, fetchImpl = globalThis.fetch, clock = globalThis, requestTimeoutMs = 15000,
  maxBytes = DEFAULT_MAX_BYTES, idFactory = randomUUID,
  segmentDurationMs = DEFAULT_SEGMENT_DURATION_MS,
  overlapDurationMs = DEFAULT_OVERLAP_DURATION_MS,
  maxPendingSegments = DEFAULT_MAX_PENDING_SEGMENTS,
} = {}) {
  const url = isLoopbackEndpoint(endpoint).toString();
  if (typeof fetchImpl !== 'function') throw new TypeError('A fetch implementation is required.');
  if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > 120000) throw new TypeError('Invalid transcription timeout.');
  if (!Number.isInteger(maxBytes) || maxBytes < 2 || maxBytes > DEFAULT_MAX_BYTES || maxBytes % 2 !== 0) throw new TypeError('Invalid transcription payload limit.');
  if (!Number.isInteger(segmentDurationMs) || segmentDurationMs < 500 || segmentDurationMs > 30000) throw new TypeError('Invalid transcription segment duration.');
  if (!Number.isInteger(overlapDurationMs) || overlapDurationMs < 0 || overlapDurationMs >= segmentDurationMs || overlapDurationMs > 5000) throw new TypeError('Invalid transcription overlap duration.');
  if (!Number.isInteger(maxPendingSegments) || maxPendingSegments < 1 || maxPendingSegments > 16) throw new TypeError('Invalid pending segment limit.');
  const setTimer = typeof clock.setTimeout === 'function' ? clock.setTimeout.bind(clock) : globalThis.setTimeout.bind(globalThis);
  const clearTimer = typeof clock.clearTimeout === 'function' ? clock.clearTimeout.bind(clock) : globalThis.clearTimeout.bind(globalThis);
  const now = typeof clock.now === 'function' ? clock.now.bind(clock) : Date.now;
  let current = null;
  const isCurrent = (run) => current === run && run.state !== 'stopped';
  function event(run, type, fields = {}) {
    if (isCurrent(run)) run.emit({ type, provider: 'local-http', timestamp: now(), ...fields });
  }
  function publish(run, type, fields = {}) {
    if (!isCurrent(run)) return;
    if (run.state === 'paused') run.pendingEvent = { type, fields };
    else event(run, type, fields);
  }
  function fail(run, code) {
    if (!isCurrent(run) || run.state === 'error') return;
    run.parts = []; run.bufferedBytes = 0; run.state = 'error'; run.inputEnded = true;
    run.controller?.abort();
    publish(run, 'transcript.error', { code, message: MESSAGES[code] });
  }

  async function requestSegment(run, pcm, sequence) {
    if (!isCurrent(run) || run.state === 'error') return;
    run.controller = new AbortController();
    const signal = run.controller.signal;
    let cancel;
    const aborted = new Promise((_resolve, reject) => {
      cancel = () => reject(Object.assign(new Error('Cancelled'), { code: run.timedOut ? 'TRANSCRIPTION_TIMEOUT' : 'ABORTED' }));
      signal.addEventListener('abort', cancel, { once: true });
    });
    const timer = setTimer(() => { run.timedOut = true; run.controller.abort(); }, requestTimeoutMs);
    try {
      const body = createWav(pcm, run.format);
      // Redirects must never forward recorded audio to another endpoint.
      const result = await Promise.race([aborted, (async () => {
        const response = await fetchImpl(url, {
          method: 'POST', redirect: 'error',
          headers: { accept: 'application/json', 'content-type': 'audio/wav', 'x-coding-help-request': idFactory() },
          body, signal,
        });
        if (signal.aborted) {
          Promise.resolve(response?.body?.cancel?.()).catch(() => {});
          throw new Error('Cancelled');
        }
        if (response?.ok !== true) {
          Promise.resolve(response?.body?.cancel?.()).catch(() => {});
          throw new Error('Service unavailable');
        }
        return readBoundedJson(response);
      })()]);
      if (!isCurrent(run)) return;
      if (typeof result?.text !== 'string' || result.text.length > MAX_TEXT_LENGTH) throw badResponse();
      const merged = mergeTranscript(run.transcript, result.text);
      if (merged.length > MAX_AGGREGATE_TEXT_LENGTH) throw badResponse();
      if (merged !== run.transcript) {
        run.transcript = merged;
        if (!run.inputEnded) publish(run, 'transcript.partial', { text: merged, demo: false, sequence });
      }
    } catch (cause) {
      if (!isCurrent(run)) return;
      fail(run, run.timedOut ? 'TRANSCRIPTION_TIMEOUT' : (cause?.code === 'TRANSCRIPTION_BAD_RESPONSE' ? 'TRANSCRIPTION_BAD_RESPONSE' : 'TRANSCRIPTION_UNAVAILABLE'));
    } finally {
      clearTimer(timer); signal.removeEventListener('abort', cancel);
      run.controller.abort(); run.controller = null;
    }
  }

  function enqueueSegment(run, pcm) {
    if (!pcm.length || run.state === 'error') return false;
    if (run.pendingSegments >= maxPendingSegments) { fail(run, 'TRANSCRIPTION_BACKPRESSURE'); return false; }
    const prefix = run.overlap;
    const body = prefix.length ? Buffer.concat([prefix, pcm]) : pcm;
    if (run.bufferedBytes + run.queuedBytes + body.length > maxBytes) { fail(run, 'TRANSCRIPTION_PAYLOAD_TOO_LARGE'); return false; }
    const overlapBytes = overlapDurationMs ? Math.min(pcm.length, durationBytes(run.format, overlapDurationMs)) : 0;
    run.overlap = overlapBytes ? Buffer.from(pcm.subarray(pcm.length - overlapBytes)) : Buffer.alloc(0);
    const sequence = ++run.sequence;
    run.pendingSegments++;
    run.queuedBytes += body.length;
    run.queue = run.queue.then(async () => {
      try { await requestSegment(run, body, sequence); }
      finally { run.pendingSegments--; run.queuedBytes -= body.length; }
    });
    return true;
  }

  function queueCompleteSegments(run) {
    const segmentBytes = durationBytes(run.format, segmentDurationMs);
    while (run.bufferedBytes >= segmentBytes && run.state !== 'error') {
      if (!enqueueSegment(run, takeBuffered(run, segmentBytes))) return false;
    }
    return run.state !== 'error';
  }

  function finishAudio() {
    const run = current;
    if (!run) return Promise.resolve();
    if (run.completion) return run.completion;
    if (!['active', 'paused'].includes(run.state)) return Promise.resolve();
    run.inputEnded = true;
    if (run.bufferedBytes) enqueueSegment(run, takeBuffered(run, run.bufferedBytes));
    run.completion = run.queue.then(() => {
      if (!isCurrent(run) || run.state === 'error') return;
      run.finished = true;
      if (run.transcript) publish(run, 'transcript.final', { text: run.transcript, demo: false, segments: run.sequence });
      else if (run.sequence) publish(run, 'transcript.empty', { text: '', demo: false, segments: run.sequence });
      if (run.state !== 'paused') run.state = 'completed';
    });
    return run.completion;
  }
  return {
    start(options = {}) {
      if (current && ['active', 'paused'].includes(current.state)) return false;
      current = { state: 'active', emit: typeof options.emit === 'function' ? options.emit : () => {},
        parts: [], bufferedBytes: 0, queuedBytes: 0, totalBytes: 0, chunks: 0,
        inputEnded: false, finished: false, pendingEvent: null, transcript: '', overlap: Buffer.alloc(0),
        pendingSegments: 0, sequence: 0, queue: Promise.resolve(), completion: null, controller: null, timedOut: false,
        format: { sampleRate: 16000, channels: 1, bitsPerSample: 16 } };
      return true;
    },
    pause() {
      if (current?.state === 'active') current.state = 'paused';
    },
    resume() {
      const run = current;
      if (!run || run.state !== 'paused') return;
      run.state = run.finished ? 'completed' : 'active';
      const pending = run.pendingEvent; run.pendingEvent = null;
      if (pending) event(run, pending.type, pending.fields);
    },
    stop() {
      if (!current) return;
      current.state = 'stopped'; current.controller?.abort(); current.parts = []; current.pendingEvent = null;
      current.emit = () => {}; current.bufferedBytes = 0; current.totalBytes = 0; current.chunks = 0; current.transcript = '';
    },
    pushAudio(chunk) {
      const run = current;
      if (!run || run.state !== 'active' || run.inputEnded) return false;
      if (!(chunk instanceof Uint8Array) || !chunk.byteLength || chunk.byteLength % (run.format.channels * run.format.bitsPerSample / 8)) return false;
      if (run.bufferedBytes + run.queuedBytes + chunk.byteLength > maxBytes || run.chunks >= MAX_CHUNKS) { fail(run, 'TRANSCRIPTION_PAYLOAD_TOO_LARGE'); return false; }
      run.parts.push(Buffer.from(chunk)); run.bufferedBytes += chunk.byteLength; run.totalBytes += chunk.byteLength; run.chunks++;
      return queueCompleteSegments(run);
    },
    finishAudio,
    setAudioFormat(next = {}) {
      const run = current;
      if (!run || !['active', 'paused'].includes(run.state)) return false;
      if (!validFormat(next) || (run.totalBytes && ['sampleRate', 'channels', 'bitsPerSample'].some((key) => next[key] !== run.format[key]))) {
        fail(run, 'TRANSCRIPTION_INVALID_FORMAT'); return false;
      }
      run.format = { sampleRate: next.sampleRate, channels: next.channels, bitsPerSample: next.bitsPerSample }; return true;
    },
    getAudioStats: () => ({ bytes: current?.totalBytes || 0, chunks: current?.chunks || 0 }),
    getMode: () => 'local-http', getState: () => current?.state || 'idle', getEndpoint: () => url,
  };
}

module.exports = {
  DEFAULT_MAX_PENDING_SEGMENTS,
  DEFAULT_OVERLAP_DURATION_MS,
  DEFAULT_SEGMENT_DURATION_MS,
  MAX_AGGREGATE_TEXT_LENGTH,
  MAX_RESPONSE_BYTES,
  MESSAGES,
  createLocalHttpTranscriptionProvider,
  createWav,
  durationBytes,
  isLoopbackEndpoint,
  mergeTranscript,
  readBoundedJson,
};
