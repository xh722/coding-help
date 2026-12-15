'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { buildAsrLaunch, defaultPython, parseArgs, startAsrDesktop } = require('../tools/start-asr-desktop.cjs');

test('buildAsrLaunch wires a local model into the desktop ASR supervisor', () => {
  const launch = buildAsrLaunch({
    repositoryRoot: '/repo',
    model: '/models/base',
    python: '/venv/bin/python',
    port: 43210,
    downloadRoot: '/models/cache',
    device: 'cpu',
    computeType: 'int8',
    cpuThreads: 4,
  });

  assert.deepEqual(launch.command, [
    '/venv/bin/python',
    '/repo/services/local-asr/faster_whisper_server.py',
    '--host', '127.0.0.1',
    '--port', '43210',
    '--model', '/models/base',
    '--device', 'cpu',
    '--compute-type', 'int8',
    '--cpu-threads', '4',
    '--download-root', '/models/cache',
  ]);
  assert.equal(launch.environment.WHISPER_MODEL, '/models/base');
  assert.equal(launch.environment.CODING_HELP_TRANSCRIPTION_URL, 'http://127.0.0.1:43210/transcribe');
  assert.equal(launch.environment.CODING_HELP_ASR_COMMAND, JSON.stringify(launch.command));
  assert.equal(launch.environment.WHISPER_MODEL_CACHE, '/models/cache');
});

test('buildAsrLaunch applies the explicit VAD override without changing external commands', () => {
  const launch = buildAsrLaunch({
    repositoryRoot: '/repo',
    model: '/models/base',
    python: '/venv/bin/python',
    noVadFilter: true,
  });
  assert.equal(launch.command.at(-1), '--no-vad-filter');
});

test('buildAsrLaunch rejects invalid local runtime configuration', () => {
  assert.throws(() => buildAsrLaunch({ repositoryRoot: '/repo', model: '', python: '/venv/bin/python' }), /model/i);
  assert.throws(() => buildAsrLaunch({ repositoryRoot: '/repo', model: '/models/base', python: '/venv/bin/python', port: 0 }), /port/i);
  assert.throws(() => buildAsrLaunch({ repositoryRoot: '/repo', model: '/models/base', python: '/venv/bin/python', cpuThreads: 0 }), /thread/i);
});

test('defaultPython prefers the ignored project runtime and parseArgs preserves Electron arguments', () => {
  assert.equal(defaultPython('/repo', 'linux', {}, (candidate) => candidate === '/repo/.runtime/asr-venv/bin/python'), '/repo/.runtime/asr-venv/bin/python');
  assert.deepEqual(parseArgs(['--model', '/models/base', '--no-vad-filter', '--', '--disable-gpu']), {
    model: '/models/base',
    noVadFilter: true,
    electronArgs: ['--disable-gpu'],
  });
});

test('startAsrDesktop launches Electron with generated ASR environment', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-start-asr-'));
  fs.mkdirSync(path.join(root, 'services', 'local-asr'), { recursive: true });
  fs.mkdirSync(path.join(root, 'models'));
  fs.writeFileSync(path.join(root, 'services', 'local-asr', 'faster_whisper_server.py'), '');
  const calls = [];
  const child = { once() {} };
  const result = startAsrDesktop({
    repositoryRoot: root,
    argv: ['--model', path.join(root, 'models'), '--port', '43210', '--', '--disable-gpu'],
    env: {},
    electronPath: '/usr/bin/electron',
    spawnImpl(command, args, options) { calls.push({ command, args, options }); return child; },
  });
  assert.equal(result.launch.environment.CODING_HELP_TRANSCRIPTION_URL, 'http://127.0.0.1:43210/transcribe');
  assert.deepEqual(calls[0].args, [root, '--disable-gpu']);
  assert.equal(calls[0].options.shell, false);
  assert.equal(JSON.parse(calls[0].options.env.CODING_HELP_ASR_COMMAND)[7], path.join(root, 'models'));
});
