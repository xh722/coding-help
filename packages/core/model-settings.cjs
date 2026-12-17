'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { normalizeModelProtocol } = require('../providers/model-provider.cjs');

const SETTINGS_VERSION = 1;

function normalizeModelSettings(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Model settings must be an object.');
  const endpoint = typeof value.endpoint === 'string' ? value.endpoint.trim() : '';
  const apiKey = typeof value.apiKey === 'string' ? value.apiKey.trim() : '';
  const model = typeof value.model === 'string' ? value.model.trim() : '';
  const protocol = normalizeModelProtocol(value.protocol);
  if (!endpoint && (apiKey || model || protocol !== 'auto')) throw new TypeError('Model endpoint is required when other model settings are provided.');
  if (endpoint) {
    let url;
    try { url = new URL(endpoint); } catch { throw new TypeError('Model endpoint must be a valid HTTP URL.'); }
    if (!['http:', 'https:'].includes(url.protocol)) throw new TypeError('Model endpoint must be an HTTP URL.');
    if (url.username || url.password) throw new TypeError('Model endpoint must not contain credentials.');
  }
  return { endpoint, apiKey, model, protocol };
}

function publicModelSettings(value = {}) {
  const settings = normalizeModelSettings(value);
  return {
    endpoint: settings.endpoint,
    model: settings.model,
    protocol: settings.protocol,
    configured: Boolean(settings.endpoint),
    hasApiKey: Boolean(settings.apiKey),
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
