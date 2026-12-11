'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { buildAsrDiagnostics } = require('../packages/core/asr-diagnostics.cjs');

test('ASR diagnostics identifies an unconfigured demo setup without leaking paths', () => {
  const report = buildAsrDiagnostics({ env: {} });
  assert.deepEqual(report, {
    mode: 'demo',
    endpoint: { status: 'missing', loopback: false },
    model: { status: 'missing' },
    service: { status: 'missing', executable: null },
    recommendedCommand: 'WHISPER_MODEL=/path/to/model python3 services/local-asr/faster_whisper_server.py',
  });
});

test('ASR diagnostics reports loopback endpoint and local model state', () => {
  const files = new Set(['/models/whisper']);
  const fsImpl = {
    existsSync: (value) => files.has(value),
    statSync: () => ({ isDirectory: () => true }),
  };
  const report = buildAsrDiagnostics({
    endpoint: 'http://localhost:8765/transcribe',
    command: ['python3', '/private/server.py'],
    modelPath: '/models/whisper',
    fsImpl,
  });
  assert.equal(report.mode, 'loopback');
  assert.deepEqual(report.endpoint, { status: 'configured', loopback: true, address: 'http://127.0.0.1:8765' });
  assert.deepEqual(report.model, { status: 'ready' });
  assert.deepEqual(report.service, { status: 'configured', executable: 'python3' });
  assert.doesNotMatch(JSON.stringify(report), /private|models/);
});

test('ASR diagnostics distinguishes invalid endpoint and missing model', () => {
  const report = buildAsrDiagnostics({
    endpoint: 'https://example.com/transcribe',
    command: ['python3', 'server.py'],
    modelPath: '/missing/model',
    fsImpl: { existsSync: () => false, statSync: () => ({ isDirectory: () => false }) },
  });
  assert.deepEqual(report.endpoint, { status: 'invalid', loopback: false });
  assert.deepEqual(report.model, { status: 'missing' });
  assert.deepEqual(report.service, { status: 'configured', executable: 'python3' });
  assert.equal(report.mode, 'demo');
});
