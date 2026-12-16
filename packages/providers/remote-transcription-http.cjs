'use strict';

const { randomUUID } = require('node:crypto');
const {
  createWav,
  durationBytes,
  mergeTranscript,
  readBoundedJson,
} = require('./transcription-http.cjs');

const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;
const MAX_CHUNKS = 65536;
const MAX_TEXT_LENGTH = 20000;
const MAX_AGGREGATE_TEXT_LENGTH = 100000;
const DEFAULT_SEGMENT_DURATION_MS = 5000;
const DEFAULT_OVERLAP_DURATION_MS = 500;
const DEFAULT_MAX_PENDING_SEGMENTS = 3;
const MESSAGES = Object.freeze({
  TRANSCRIPTION_UNAVAILABLE: 'The configured model API could not process the audio.',
  TRANSCRIPTION_TIMEOUT: 'The configured model API timed out.',
  TRANSCRIPTION_BACKPRESSURE: 'The configured model API could not keep up with the audio stream.',
  TRANSCRIPTION_PAYLOAD_TOO_LARGE: 'This audio segment is too large for the configured model API.',
  TRANSCRIPTION_INVALID_FORMAT: 'The audio format is not supported by the configured model API.',
  TRANSCRIPTION_BAD_RESPONSE: 'The configured model API returned an invalid response.',
});

function parseEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint.trim()) throw new TypeError('Remote transcription endpoint is required.');
  let url;
  try { url = new URL(endpoint); } catch { throw new TypeError('Remote transcription endpoint must be a valid URL.'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
    throw new TypeError('Remote transcription endpoint must be an HTTP URL without embedded credentials.');
  }
  return url;
}

function deriveTranscriptionEndpoint(endpoint) {
  const url = parseEndpoint(endpoint);
  const pathname = url.pathname.replace(/\/+$/u, '');
  if (/(?:^|\/)chat\/completions$/iu.test(pathname) || /(?:^|\/)responses$/iu.test(pathname)) {
    url.pathname = pathname.replace(/\/(?:chat\/completions|responses)$/iu, '/audio/transcriptions');
  } else if (/\/v\d+$/iu.test(pathname)) {
    url.pathname = `${pathname}/audio/transcriptions`;
  } else if (!pathname) {
    url.pathname = '/audio/transcriptions';
  }
  return url.toString();
}

function createRemoteHttpTranscriptionProvider({
  endpoint,
  apiKey = '',
  model = '',
  fetchImpl = globalThis.fetch,
  clock = globalThis,
  requestTimeoutMs = 30000,
  maxBytes = DEFAULT_MAX_BYTES,
  idFactory = randomUUID,
  segmentDurationMs = DEFAULT_SEGMENT_DURATION_MS,
  overlapDurationMs = DEFAULT_OVERLAP_DURATION_MS,
  maxPendingSegments = DEFAULT_MAX_PENDING_SEGMENTS,
} = {}) {
  const url = deriveTranscriptionEndpoint(endpoint);
  if (typeof fetchImpl !== 'function') throw new TypeError('A remote transcription fetch implementation is required.');
  if (typeof apiKey !== 'string' || apiKey.length > 4096) throw new TypeError('Invalid remote transcription API key.');
  if (typeof model !== 'string' || model.length > 256) throw new TypeError('Invalid remote transcription model.');
  if (!Number.isInteger(requestTimeoutMs) || requestTimeoutMs < 1 || requestTimeoutMs > 120000) throw new TypeError('Invalid remote transcription timeout.');
  if (!Number.isInteger(maxBytes) || maxBytes < 2 || maxBytes > DEFAULT_MAX_BYTES || maxBytes % 2 !== 0) throw new TypeError('Invalid remote transcription payload limit.');
  if (!Number.isInteger(segmentDurationMs) || segmentDurationMs < 500 || segmentDurationMs > 30000) throw new TypeError('Invalid remote transcription segment duration.');
  if (!Number.isInteger(overlapDurationMs) || overlapDurationMs < 0 || overlapDurationMs >= segmentDurationMs || overlapDurationMs > 5000) throw new TypeError('Invalid remote transcription overlap duration.');
  if (!Number.isInteger(maxPendingSegments) || maxPendingSegments < 1 || maxPendingSegments > 16) throw new TypeError('Invalid remote transcription pending segment limit.');

  const setTimer = typeof clock.setTimeout === 'function' ? clock.setTimeout.bind(clock) : globalThis.setTimeout.bind(globalThis);
  const clearTimer = typeof clock.clearTimeout === 'function' ? clock.clearTimeout.bind(clock) : globalThis.clearTimeout.bind(globalThis);
  const now = typeof clock.now === 'function' ? clock.now.bind(clock) : Date.now;
  let current = null;
  const isCurrent = (run) => current === run && run.state !== 'stopped';
  function event(run, type, fields = {}) {
    if (isCurrent(run)) run.emit({ type, provider: 'remote-http', timestamp: now(), ...fields });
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
      const wav = createWav(pcm, run.format);
      const form = new FormData();
      form.append('file', new Blob([wav], { type: 'audio/wav' }), 'audio.wav');
      form.append('response_format', 'json');
      if (model) form.append('model', model);
      const result = await Promise.race([aborted, (async () => {
        const response = await fetchImpl(url, {
          method: 'POST', redirect: 'error', signal,
          headers: { accept: 'application/json', ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}), 'x-coding-help-request': idFactory() },
          body: form,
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
      const text = typeof result?.text === 'string' ? result.text : typeof result?.transcript === 'string' ? result.transcript : '';
      if (text.length > MAX_TEXT_LENGTH) throw Object.assign(new Error('Invalid response'), { code: 'TRANSCRIPTION_BAD_RESPONSE' });
      const merged = mergeTranscript(run.transcript, text);
      if (merged.length > MAX_AGGREGATE_TEXT_LENGTH) throw Object.assign(new Error('Invalid response'), { code: 'TRANSCRIPTION_BAD_RESPONSE' });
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

  function takeBuffered(run, count) {
    const joined = Buffer.concat(run.parts, run.bufferedBytes);
    const selected = Buffer.from(joined.subarray(0, count));
    const remainder = joined.subarray(count);
    run.parts = remainder.length ? [Buffer.from(remainder)] : [];
    run.bufferedBytes -= selected.length;
    return selected;
  }
  function enqueueSegment(run, pcm) {
    if (!pcm.length || run.state === 'error') return false;
    if (run.pendingSegments >= maxPendingSegments) { fail(run, 'TRANSCRIPTION_BACKPRESSURE'); return false; }
    const body = run.overlap.length ? Buffer.concat([run.overlap, pcm]) : pcm;
    if (run.bufferedBytes + run.queuedBytes + body.length > maxBytes) { fail(run, 'TRANSCRIPTION_PAYLOAD_TOO_LARGE'); return false; }
    const overlapBytes = overlapDurationMs ? Math.min(pcm.length, durationBytes(run.format, overlapDurationMs)) : 0;
    run.overlap = overlapBytes ? Buffer.from(pcm.subarray(pcm.length - overlapBytes)) : Buffer.alloc(0);
    const sequence = ++run.sequence;
    run.pendingSegments++; run.queuedBytes += body.length;
    run.queue = run.queue.then(async () => {
      try { await requestSegment(run, body, sequence); }
      finally { run.pendingSegments--; run.queuedBytes -= body.length; }
    });
    return true;
  }
  function queueCompleteSegments(run) {
    const segmentBytes = durationBytes(run.format, segmentDurationMs);
    while (run.bufferedBytes >= segmentBytes && run.state !== 'error') if (!enqueueSegment(run, takeBuffered(run, segmentBytes))) return false;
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
      current = { state: 'active', emit: typeof options.emit === 'function' ? options.emit : () => {}, parts: [], bufferedBytes: 0, queuedBytes: 0, totalBytes: 0, chunks: 0, inputEnded: false, finished: false, pendingEvent: null, transcript: '', overlap: Buffer.alloc(0), pendingSegments: 0, sequence: 0, queue: Promise.resolve(), completion: null, controller: null, timedOut: false, format: { sampleRate: 16000, channels: 1, bitsPerSample: 16 } };
      return true;
    },
    pause() { if (current?.state === 'active') current.state = 'paused'; },
    resume() {
      const run = current;
      if (!run || run.state !== 'paused') return;
      run.state = run.finished ? 'completed' : 'active';
      const pending = run.pendingEvent; run.pendingEvent = null;
      if (pending) event(run, pending.type, pending.fields);
    },
    stop() {
      if (!current) return;
      current.state = 'stopped'; current.controller?.abort(); current.parts = []; current.pendingEvent = null; current.emit = () => {}; current.bufferedBytes = 0; current.totalBytes = 0; current.chunks = 0; current.transcript = '';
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
      const valid = Number.isInteger(next.sampleRate) && next.sampleRate > 0 && next.sampleRate <= 384000 && Number.isInteger(next.channels) && next.channels > 0 && next.channels <= 32 && [8, 16, 24, 32].includes(next.bitsPerSample);
      if (!valid || (run.totalBytes && ['sampleRate', 'channels', 'bitsPerSample'].some((key) => next[key] !== run.format[key]))) { fail(run, 'TRANSCRIPTION_INVALID_FORMAT'); return false; }
      run.format = { sampleRate: next.sampleRate, channels: next.channels, bitsPerSample: next.bitsPerSample };
      return true;
    },
    getAudioStats: () => ({ bytes: current?.totalBytes || 0, chunks: current?.chunks || 0 }),
    getMode: () => 'remote-http',
    getEndpoint: () => url,
  };
}

module.exports = {
  createRemoteHttpTranscriptionProvider,
  deriveTranscriptionEndpoint,
  MESSAGES,
};
