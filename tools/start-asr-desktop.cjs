'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const DEFAULT_PORT = 43123;
const DEFAULT_HOST = '127.0.0.1';

function requireString(value, name) {
  if (typeof value !== 'string' || !value.trim()) throw new TypeError(`${name} is required`);
  return value;
}

function validatePort(value) {
  if (!Number.isInteger(value) || value < 1 || value > 65535) throw new TypeError('port must be an integer from 1 to 65535');
  return value;
}

function validateCpuThreads(value) {
  if (!Number.isInteger(value) || value < 1 || value > 256) throw new TypeError('cpu threads must be an integer from 1 to 256');
  return value;
}

function buildAsrLaunch({
  repositoryRoot = path.resolve(__dirname, '..'),
  model,
  python,
  port = DEFAULT_PORT,
  downloadRoot = path.join(repositoryRoot, '.runtime', 'models'),
  device = 'cpu',
  computeType = 'int8',
  cpuThreads = 4,
  noVadFilter = false,
} = {}) {
  const root = requireString(repositoryRoot, 'repository root');
  const selectedModel = requireString(model, 'model');
  const selectedPython = requireString(python, 'python');
  const selectedDevice = requireString(device, 'device');
  const selectedComputeType = requireString(computeType, 'compute type');
  const selectedPort = validatePort(port);
  const selectedThreads = validateCpuThreads(cpuThreads);
  const serverPath = path.join(root, 'services', 'local-asr', 'faster_whisper_server.py');
  const selectedDownloadRoot = requireString(downloadRoot, 'download root');
  const command = [
    selectedPython,
    serverPath,
    '--host', DEFAULT_HOST,
    '--port', String(selectedPort),
    '--model', selectedModel,
    '--device', selectedDevice,
    '--compute-type', selectedComputeType,
    '--cpu-threads', String(selectedThreads),
    '--download-root', selectedDownloadRoot,
  ];
  if (noVadFilter) command.push('--no-vad-filter');
  return {
    command,
    environment: {
      WHISPER_MODEL: selectedModel,
      WHISPER_MODEL_CACHE: selectedDownloadRoot,
      CODING_HELP_ASR_COMMAND: JSON.stringify(command),
      CODING_HELP_TRANSCRIPTION_URL: `http://${DEFAULT_HOST}:${selectedPort}/transcribe`,
      ...(noVadFilter ? { CODING_HELP_ASR_NO_VAD_FILTER: '1' } : {}),
    },
  };
}

function parseValue(args, index, name) {
  const value = args[index + 1];
  if (!value || value.startsWith('--')) throw new TypeError(`${name} requires a value`);
  return value;
}

function parseArgs(argv) {
  const options = { electronArgs: [] };
  let passThrough = false;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (passThrough) { options.electronArgs.push(arg); continue; }
    if (arg === '--') { passThrough = true; continue; }
    if (arg === '--model') { options.model = parseValue(argv, index, '--model'); index += 1; continue; }
    if (arg === '--python') { options.python = parseValue(argv, index, '--python'); index += 1; continue; }
    if (arg === '--port') { options.port = Number(parseValue(argv, index, '--port')); index += 1; continue; }
    if (arg === '--download-root') { options.downloadRoot = parseValue(argv, index, '--download-root'); index += 1; continue; }
    if (arg === '--device') { options.device = parseValue(argv, index, '--device'); index += 1; continue; }
    if (arg === '--compute-type') { options.computeType = parseValue(argv, index, '--compute-type'); index += 1; continue; }
    if (arg === '--cpu-threads') { options.cpuThreads = Number(parseValue(argv, index, '--cpu-threads')); index += 1; continue; }
    if (arg === '--no-vad-filter') { options.noVadFilter = true; continue; }
    throw new TypeError(`unknown option: ${arg}`);
  }
  return options;
}

function defaultPython(repositoryRoot, platform = process.platform, env = process.env, existsSync = fs.existsSync) {
  if (env.CODING_HELP_ASR_PYTHON) return env.CODING_HELP_ASR_PYTHON;
  const relative = platform === 'win32' ? ['.runtime', 'asr-venv', 'Scripts', 'python.exe'] : ['.runtime', 'asr-venv', 'bin', 'python'];
  const candidate = path.join(repositoryRoot, ...relative);
  return existsSync(candidate) ? candidate : (platform === 'win32' ? 'python' : 'python3');
}

function startAsrDesktop({ argv = process.argv.slice(2), env = process.env, spawnImpl = spawn, electronPath = require('electron'), repositoryRoot = path.resolve(__dirname, '..') } = {}) {
  const options = parseArgs(argv);
  options.python ||= defaultPython(repositoryRoot, process.platform, env);
  const launch = buildAsrLaunch({ ...options, repositoryRoot });
  if (!fs.existsSync(launch.command[1])) throw new Error('bundled local ASR server is missing');
  try {
    if (!fs.statSync(launch.command[7]).isDirectory()) throw new Error('local ASR model directory is missing');
  } catch {
    throw new Error('local ASR model directory is missing');
  }
  const child = spawnImpl(electronPath, [repositoryRoot, ...options.electronArgs], {
    env: { ...env, ...launch.environment },
    stdio: 'inherit',
    shell: false,
  });
  child.once?.('exit', (code, signal) => {
    if (signal) process.kill(process.pid, signal);
    else process.exitCode = Number.isInteger(code) ? code : 1;
  });
  return { child, launch };
}

if (require.main === module) {
  try {
    startAsrDesktop();
  } catch (error) {
    console.error(`NOT STARTED: ${error instanceof Error ? error.message : 'invalid ASR desktop configuration'}`);
    process.exitCode = 2;
  }
}

module.exports = { buildAsrLaunch, defaultPython, parseArgs, startAsrDesktop };
