'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  DEFAULT_DESKTOP_SHELL_SETTINGS,
  createDesktopShellSettingsStore,
  normalizeDesktopShellSettings,
} = require('../packages/core/desktop-shell.cjs');

test('desktop shell settings default to privacy-first shared stealth and tray behavior', () => {
  assert.deepEqual(normalizeDesktopShellSettings(), {
    ...DEFAULT_DESKTOP_SHELL_SETTINGS,
    overlayClickThrough: false,
  });
  assert.deepEqual(normalizeDesktopShellSettings({ sharedStealth: false }), {
    sharedStealth: false,
    minimizeToTray: true,
    overlayClickThrough: false,
  });
});

test('desktop shell settings reject unknown values and persist atomically', () => {
  assert.throws(() => normalizeDesktopShellSettings({ sharedStealth: 'yes' }), /sharedStealth/);
  assert.throws(() => normalizeDesktopShellSettings({ minimizeToTray: 1 }), /minimizeToTray/);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-shell-settings-'));
  const filePath = path.join(root, 'desktop-shell.json');
  try {
    const store = createDesktopShellSettingsStore(filePath);
    assert.equal(store.read(), null);
    store.write({ sharedStealth: false, minimizeToTray: false, overlayClickThrough: true });
    assert.deepEqual(store.read(), { sharedStealth: false, minimizeToTray: false, overlayClickThrough: true });
    assert.equal(fs.existsSync(`${filePath}.tmp`), false);
    fs.writeFileSync(filePath, '{"version":999,"settings":{}}');
    assert.equal(store.read(), null);
    fs.writeFileSync(filePath, '{"version":1,"settings":{"sharedStealth":false,"minimizeToTray":false}}');
    assert.deepEqual(store.read(), { sharedStealth: false, minimizeToTray: false, overlayClickThrough: false });
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
