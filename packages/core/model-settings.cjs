'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { normalizeModelProtocol } = require('../providers/model-provider.cjs');

const SETTINGS_VERSION = 2;
const MAX_ALTERNATE_MODELS = 3;
const MODEL_PROFILE_NAMES = Object.freeze(['interview', 'coding', 'transcription']);
const MODEL_CONNECTION_STATES = Object.freeze(['success', 'failure']);

function normalizeModelProfileConfig(value, label = 'Model settings') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} must be an object.`);
  const endpoint = typeof value.endpoint === 'string' ? value.endpoint.trim() : '';
  const apiKey = typeof value.apiKey === 'string' ? value.apiKey.trim() : '';
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  const protocol = normalizeModelProtocol(value.protocol);
  if (endpoint) {
    let url;
    try { url = new URL(endpoint); } catch { throw new TypeError(`${label} endpoint must be a valid HTTP URL.`); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError(`${label} endpoint must be an HTTP URL.`);
    if (url.username || url.password) throw new TypeError(`${label} endpoint must not contain credentials.`);
  }
  return { endpoint, apiKey, model, protocol };
}

function normalizeModelConnection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const state = MODEL_CONNECTION_STATES.includes(value.state) ? value.state : null;
  const fingerprint = typeof value.fingerprint === 'string' && /^[a-f0-9]{64}$/i.test(value.fingerprint) ? value.fingerprint.toLowerCase() : '';
  if (!state || !fingerprint) return null;
  const testedAt = typeof value.testedAt === 'string' && Number.isFinite(Date.parse(value.testedAt)) ? new Date(value.testedAt).toISOString() : null;
  const protocol = normalizeModelProtocol(value.protocol);
  const latencyMs = Number.isSafeInteger(value.latencyMs) && value.latencyMs >= 0 ? value.latencyMs : null;
  const code = typeof value.code === 'string' && value.code.trim() ? value.code.trim().slice(0, 80) : null;
  return {
    state,
    fingerprint,
    ...(testedAt ? { testedAt } : {}),
    protocol,
    ...(latencyMs !== null ? { latencyMs } : {}),
    ...(code ? { code } : {}),
  };
}

function normalizeModelProfile(value, label = 'Model settings') {
  const profile = normalizeModelProfileConfig(value, label);
  const connection = normalizeModelConnection(value?.connection);
  return connection ? { ...profile, connection } : profile;
}

function modelProfileFingerprint(value) {
  const profile = normalizeModelProfileConfig(value || {});
  return createHash('sha256').update(JSON.stringify({
    endpoint: profile.endpoint,
    model: profile.model,
    protocol: profile.protocol,
    apiKey: profile.apiKey,
  })).digest('hex');
}

function normalizeAlternates(value, label = 'Alternate models') {
  const rawAlternates = value === undefined ? [] : value;
  if (!Array.isArray(rawAlternates)) throw new TypeError(`${label} must be an array.`);
  if (rawAlternates.length > MAX_ALTERNATE_MODELS) throw new TypeError(`${label} support at most ${MAX_ALTERNATE_MODELS} profiles.`);
  return rawAlternates.map((profile, index) => {
    const normalized = normalizeModelProfile(profile, `${label} ${index + 1}`);
    if (!normalized.endpoint) throw new TypeError(`${label} ${index + 1} endpoint is required.`);
    return normalized;
  });
}

function validateModelProfile(profile, label) {
  if (!profile.endpoint && (profile.apiKey || profile.model || profile.protocol !== 'auto')) throw new TypeError(`${label} endpoint is required when other model settings are provided.`);
  return profile;
}

function normalizeModelSettings(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Model settings must be an object.');
  const legacyPrimary = validateModelProfile(normalizeModelProfile(value), 'Model settings');
  const legacyAlternates = normalizeAlternates(value.alternates, 'Alternate models');
  const rawProfiles = value.profiles === undefined ? {} : value.profiles;
  if (!rawProfiles || typeof rawProfiles !== 'object' || Array.isArray(rawProfiles)) throw new TypeError('Model profiles must be an object.');

  const interview = validateModelProfile(
    normalizeModelProfile(rawProfiles.interview === undefined ? legacyPrimary : rawProfiles.interview, 'Interview coach profile'),
    'Interview coach profile',
  );
  const codingBase = rawProfiles.coding === undefined ? legacyPrimary : rawProfiles.coding;
  const coding = validateModelProfile(normalizeModelProfile(codingBase, 'Coding profile'), 'Coding profile');
  const codingAlternates = normalizeAlternates(
    rawProfiles.coding?.alternates === undefined ? legacyAlternates : rawProfiles.coding.alternates,
    'Coding comparison models',
  );
  const transcription = validateModelProfile(
    normalizeModelProfile(rawProfiles.transcription === undefined ? legacyPrimary : rawProfiles.transcription, 'Transcription profile'),
    'Transcription profile',
  );
  const profiles = {
    interview,
    coding: { ...coding, ...(codingAlternates.length ? { alternates: codingAlternates } : {}) },
    transcription,
  };
  return {
    ...interview,
    ...(codingAlternates.length ? { alternates: codingAlternates } : {}),
    profiles,
  };
}

function publicModelProfile(value, includeAlternates = false) {
  const profile = normalizeModelProfile(value);
  const alternates = includeAlternates ? normalizeAlternates(value?.alternates, 'Coding comparison models') : [];
  const fingerprint = modelProfileFingerprint(profile);
  const connection = profile.connection?.fingerprint === fingerprint ? profile.connection : null;
  return {
    endpoint: profile.endpoint,
    model: profile.model,
    protocol: profile.protocol,
    configured: Boolean(profile.endpoint),
    hasApiKey: Boolean(profile.apiKey),
    ...(connection ? {
      connection: {
        state: connection.state,
        ...(connection.testedAt ? { testedAt: connection.testedAt } : {}),
        protocol: connection.protocol,
        ...(connection.latencyMs !== undefined ? { latencyMs: connection.latencyMs } : {}),
        ...(connection.code ? { code: connection.code } : {}),
      },
    } : {}),
    ...(alternates.length ? { alternates: alternates.map((alternate) => ({ endpoint: alternate.endpoint, model: alternate.model, protocol: alternate.protocol, configured: true, hasApiKey: Boolean(alternate.apiKey) })) } : {}),
  };
}

function publicModelSettings(value = {}) {
  const settings = normalizeModelSettings(value);
  const profiles = {
    interview: publicModelProfile(settings.profiles.interview),
    coding: publicModelProfile(settings.profiles.coding, true),
    transcription: publicModelProfile(settings.profiles.transcription),
  };
  const configured = Object.values(profiles).some((profile) => profile.configured);
  return {
    endpoint: settings.endpoint,
    model: settings.model,
    protocol: settings.protocol,
    configured,
    hasApiKey: Boolean(settings.apiKey),
    ...(settings.alternates ? { alternates: profiles.coding.alternates || [] } : {}),
    profiles,
  };
}

function createModelSettingsStore(filePath, { fs: fileSystem = fs } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) throw new TypeError('Model settings path is required.');
  const target = path.resolve(filePath);
  const temporary = `${target}.tmp`;

  function read() {
    let raw;
    try {
      raw = fileSystem.readFileSync(target, 'utf8');
    } catch (error) {
      if (error?.code === 'ENOENT') return null;
      return null;
    }
    try {
      const document = JSON.parse(raw);
      if (![1, SETTINGS_VERSION].includes(document?.version)) return null;
      return normalizeModelSettings(document.settings || {});
    } catch {
      return null;
    }
  }

  function write(value) {
    const settings = normalizeModelSettings(value);
    const document = JSON.stringify({ version: SETTINGS_VERSION, settings }, null, 2) + '\n';
    fileSystem.writeFileSync(temporary, document, { encoding: 'utf8', mode: 0o600 });
    try { fileSystem.chmodSync(temporary, 0o600); } catch {}
    fileSystem.renameSync(temporary, target);
    return settings;
  }

  function clear() {
    try { fileSystem.unlinkSync(target); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    try { fileSystem.unlinkSync(temporary); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }

  return { path: target, read, write, clear };
}

module.exports = { MODEL_CONNECTION_STATES, MODEL_PROFILE_NAMES, SETTINGS_VERSION, createModelSettingsStore, modelProfileFingerprint, normalizeModelSettings, publicModelSettings };
