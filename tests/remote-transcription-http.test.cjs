'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createRemoteHttpTranscriptionProvider,
  deriveTranscriptionEndpoint,
} = require('../packages/providers/remote-transcription-http.cjs');

function jsonResponse(body, options = {}) {
  return new Response(JSON.stringify(body), { status: options.status || 200, headers: { 'content-type': 'application/json' } });
}

test('remote transcription derives an OpenAI-compatible audio endpoint', () => {
  assert.equal(deriveTranscriptionEndpoint('https://api.example/v1/chat/completions'), 'https://api.example/v1/audio/transcriptions');
  assert.equal(deriveTranscriptionEndpoint('https://api.example/v1/'), 'https://api.example/v1/audio/transcriptions');
  assert.equal(deriveTranscriptionEndpoint('https://api.example/transcribe'), 'https://api.example/transcribe');
  assert.throws(() => deriveTranscriptionEndpoint('file:///tmp/model'), /HTTP URL/i);
});

test('remote transcription sends bounded WAV multipart with model and bearer key', async () => {
  const calls = [];
  const provider = createRemoteHttpTranscriptionProvider({
    endpoint: 'https://api.example/v1/chat/completions',
    apiKey: 'secret-key',
    model: 'whisper-1',
    fetchImpl: async (url, options) => { calls.push({ url, options }); return jsonResponse({ text: 'remote answer' }); },
  });
  const events = [];
  provider.start({ emit: (event) => events.push(event) });
  provider.setAudioFormat({ sampleRate: 16000, channels: 1, bitsPerSample: 16, format: 'pcm_s16le' });
  assert.equal(provider.pushAudio(Uint8Array.from([1, 2, 3, 4])), true);
  await provider.finishAudio();

  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.example/v1/audio/transcriptions');
  assert.equal(calls[0].options.method, 'POST');
  assert.equal(calls[0].options.headers.authorization, 'Bearer secret-key');
  assert.equal(calls[0].options.body instanceof FormData, true);
  assert.equal(calls[0].options.body.get('model'), 'whisper-1');
  assert.equal(calls[0].options.body.get('response_format'), 'json');
  const file = calls[0].options.body.get('file');
  assert.equal(file.name, 'audio.wav');
  assert.equal(file.type, 'audio/wav');
  assert.equal(Buffer.from(await file.arrayBuffer()).toString('ascii', 0, 4), 'RIFF');
  assert.deepEqual(events.map((event) => event.type), ['transcript.final']);
  assert.equal(events[0].text, 'remote answer');
  assert.equal(events[0].provider, 'remote-http');
  assert.equal(events[0].demo, false);
  provider.stop();
});

test('remote transcription sanitizes failures and does not expose credentials', async () => {
  const provider = createRemoteHttpTranscriptionProvider({
    endpoint: 'https://api.example/v1/audio/transcriptions',
    apiKey: 'secret-key',
    fetchImpl: async () => { throw new Error('private token=secret-key'); },
  });
  const events = [];
  provider.start({ emit: (event) => events.push(event) });
  provider.pushAudio(new Uint8Array([0, 0]));
  await provider.finishAudio();
  assert.equal(events.at(-1).type, 'transcript.error');
  assert.equal(events.at(-1).code, 'TRANSCRIPTION_UNAVAILABLE');
  assert.doesNotMatch(JSON.stringify(events), /secret-key|private|token/);
  provider.stop();
});
