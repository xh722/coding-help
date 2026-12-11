'use strict';

const fs = require('node:fs');
const path = require('node:path');

const LOOPBACK_HOSTS = new Set(['localhost', '127.0.0.1', '::1']);
const RECOMMENDED_COMMAND = 'WHISPER_MODEL=/path/to/model python3 services/local-asr/faster_whisper_server.py';

function readEndpoint(endpoint) {
  if (typeof endpoint !== 'string' || !endpoint.trim()) return { status: 'missing', loopback: false };
  let url;
  try { url = new URL(endpoint); } catch { return { status: 'invalid', loopback: false }; }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || !LOOPBACK_HOSTS.has(host)) {
    return { status: 'invalid', loopback: false };
  }
  if (host === 'localhost') url.hostname = '127.0.0.1';
  return { status: 'configured', loopback: true, address: url.origin };
}

function readModel(modelPath, fsImpl = fs) {
  if (typeof modelPath !== 'string' || !modelPath.trim()) return { status: 'missing' };
  try {
    if (!fsImpl.existsSync(modelPath)) return { status: 'missing' };
    return fsImpl.statSync(modelPath).isDirectory() ? { status: 'ready' } : { status: 'invalid' };
  } catch {
    return { status: 'unavailable' };
  }
}

function normalizeCommand(command) {
  if (Array.isArray(command) && command.length > 0 && command.every((part) => typeof part === 'string' && part.trim())) return command;
  if (typeof command !== 'string' || !command.trim()) return null;
  try {
    const parsed = JSON.parse(command);
    return Array.isArray(parsed) && parsed.length > 0 && parsed.every((part) => typeof part === 'string' && part.trim()) ? parsed : null;
  } catch {
    return null;
  }
}

function readService(command) {
  const normalized = normalizeCommand(command);
  if (!normalized) return { status: 'missing', executable: null };
  return { status: 'configured', executable: path.basename(normalized[0]).slice(0, 80) || null };
}

function buildAsrDiagnostics({ endpoint, command, modelPath, env = process.env, fsImpl = fs } = {}) {
  const configuredEndpoint = endpoint ?? env?.CODING_HELP_TRANSCRIPTION_URL;
  const configuredCommand = command ?? env?.CODING_HELP_ASR_COMMAND;
  const configuredModel = modelPath ?? env?.WHISPER_MODEL;
  const endpointStatus = readEndpoint(configuredEndpoint);
  return {
    mode: endpointStatus.status === 'configured' ? 'loopback' : 'demo',
    endpoint: endpointStatus,
    model: readModel(configuredModel, fsImpl),
    service: readService(configuredCommand),
    recommendedCommand: RECOMMENDED_COMMAND,
  };
}

module.exports = { RECOMMENDED_COMMAND, buildAsrDiagnostics, readEndpoint, readModel, readService };
