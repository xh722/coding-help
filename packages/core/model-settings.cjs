'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { normalizeModelProtocol } = require('../providers/model-provider.cjs');

const SETTINGS_VERSION = 1;
const MAX_ALTERNATE_MODELS = 3;

function normalizeModelProfile(value, label = 'Model settings') {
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

function normalizeModelSettings(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Model settings must be an object.');
  const primary = normalizeModelProfile(value);
  const rawAlternates = value.alternates === undefined ? [] : value.alternates;
  if (!Array.isArray(rawAlternates)) throw new TypeError('Alternate models must be an array.');
  if (rawAlternates.length > MAX_ALTERNATE_MODELS) throw new TypeError(`Alternate models support at most ${MAX_ALTERNATE_MODELS} profiles.`);
  const alternates = rawAlternates.map((profile, index) => {
    const normalized = normalizeModelProfile(profile, `Alternate model ${index + 1}`);
    if (!normalized.endpoint) throw new TypeError(`Alternate model ${index + 1} endpoint is required.`);
    return normalized;
  });
  if (!primary.endpoint && !alternates.length && (primary.apiKey || primary.model || primary.protocol !== 'auto')) throw new TypeError('Model endpoint is required when other model settings are provided.');
  return { ...primary, ...(alternates.length ? { alternates } : {}) };
}

function publicModelSettings(value = {}) {
  const settings = normalizeModelSettings(value);
  return {
    endpoint: settings.endpoint,
    model: settings.model,
    protocol: settings.protocol,
    configured: Boolean(settings.endpoint),
    hasApiKey: Boolean(settings.apiKey),
    ...(settings.alternates ? { alternates: settings.alternates.map((profile) => ({ endpoint: profile.endpoint, model: profile.model, protocol: profile.protocol, configured: true, hasApiKey: Boolean(profile.apiKey) })) } : {}),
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
      if (document?.version !== SETTINGS_VERSION) return null;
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

module.exports = { SETTINGS_VERSION, createModelSettingsStore, normalizeModelSettings, publicModelSettings };
