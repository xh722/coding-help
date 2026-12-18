'use strict';

const nodeFs = require('node:fs');
const path = require('node:path');

const DESKTOP_SHELL_SETTINGS_VERSION = 2;
const LEGACY_DESKTOP_SHELL_SETTINGS_VERSION = 1;
const DEFAULT_DESKTOP_SHELL_SETTINGS = Object.freeze({
  sharedStealth: true,
  minimizeToTray: true,
  overlayClickThrough: false,
});

function normalizeDesktopShellSettings(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Desktop shell settings must be an object.');
  const sharedStealth = value.sharedStealth === undefined ? DEFAULT_DESKTOP_SHELL_SETTINGS.sharedStealth : value.sharedStealth;
  const minimizeToTray = value.minimizeToTray === undefined ? DEFAULT_DESKTOP_SHELL_SETTINGS.minimizeToTray : value.minimizeToTray;
  const overlayClickThrough = value.overlayClickThrough === undefined ? DEFAULT_DESKTOP_SHELL_SETTINGS.overlayClickThrough : value.overlayClickThrough;
  if (typeof sharedStealth !== 'boolean') throw new TypeError('sharedStealth must be a boolean.');
  if (typeof minimizeToTray !== 'boolean') throw new TypeError('minimizeToTray must be a boolean.');
  if (typeof overlayClickThrough !== 'boolean') throw new TypeError('overlayClickThrough must be a boolean.');
  return { sharedStealth, minimizeToTray, overlayClickThrough };
}

function createDesktopShellSettingsStore(filePath, { fs = nodeFs } = {}) {
  if (typeof filePath !== 'string' || !filePath.trim()) throw new TypeError('Desktop shell settings path is required.');
  const target = path.resolve(filePath);
  const temporary = `${target}.tmp`;

  function read() {
    let raw;
    try { raw = fs.readFileSync(target, 'utf8'); } catch (error) { if (error?.code === 'ENOENT') return null; return null; }
    try {
      const document = JSON.parse(raw);
      if (![LEGACY_DESKTOP_SHELL_SETTINGS_VERSION, DESKTOP_SHELL_SETTINGS_VERSION].includes(document?.version)) return null;
      return normalizeDesktopShellSettings(document.settings || {});
    } catch { return null; }
  }

  function write(value) {
    const settings = normalizeDesktopShellSettings(value);
    const document = JSON.stringify({ version: DESKTOP_SHELL_SETTINGS_VERSION, settings }, null, 2) + '\n';
    fs.writeFileSync(temporary, document, { encoding: 'utf8', mode: 0o600 });
    try { fs.chmodSync(temporary, 0o600); } catch {}
    fs.renameSync(temporary, target);
    return settings;
  }

  function clear() {
    try { fs.unlinkSync(target); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
    try { fs.unlinkSync(temporary); } catch (error) { if (error?.code !== 'ENOENT') throw error; }
  }

  return { path: target, read, write, clear };
}

module.exports = {
  DESKTOP_SHELL_SETTINGS_VERSION,
  LEGACY_DESKTOP_SHELL_SETTINGS_VERSION,
  DEFAULT_DESKTOP_SHELL_SETTINGS,
  createDesktopShellSettingsStore,
  normalizeDesktopShellSettings,
};
