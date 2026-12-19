'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { formatDiagnostics } = require('../tools/windows-smoke-diagnostics.cjs');
const { DEFAULT_DASHBOARD_TIMEOUT_MS, DEFAULT_LAUNCH_TIMEOUT_MS, buildSmokeArgs, buildSmokeEnv, buildSmokeLaunchOptions, needsManualSignIn, resolvePackagedElectron, setPackagedElectronOverride } = require('../tools/electron-windows-smoke.cjs');

test('packaged Electron smoke uses the override path so Playwright injects its loader', () => {
  const args = buildSmokeArgs({ appRoot: 'C:/bundle/resources/app', userDataDir: 'C:/profile' });
  assert.deepEqual(args, ['C:/bundle/resources/app', '--user-data-dir=C:/profile', '--disable-gpu']);
  assert.equal(buildSmokeEnv({ executablePath: '/bundle/electron.exe', baseEnv: { CI: '1' } }).ELECTRON_OVERRIDE_DIST_PATH, '/bundle');
});

test('packaged Electron override is applied to the Playwright parent process and restored', () => {
  const previous = process.env.ELECTRON_OVERRIDE_DIST_PATH;
  delete process.env.ELECTRON_OVERRIDE_DIST_PATH;
  const restore = setPackagedElectronOverride('/bundle/electron.exe');
  assert.equal(process.env.ELECTRON_OVERRIDE_DIST_PATH, '/bundle');
  restore();
  assert.equal(process.env.ELECTRON_OVERRIDE_DIST_PATH, previous);
});

test('packaged Electron resolution refreshes the Electron module cache', () => {
  const previous = process.env.ELECTRON_OVERRIDE_DIST_PATH;
  const resolved = resolvePackagedElectron('/bundle/electron');
  assert.equal(resolved, '/bundle/electron');
  assert.equal(process.env.ELECTRON_OVERRIDE_DIST_PATH, previous);
});

test('packaged Electron launch explicitly injects the Playwright loader', () => {
  const options = buildSmokeLaunchOptions({ executablePath: '/bundle/electron.exe', appRoot: '/bundle/resources/app', userDataDir: '/profile' });
  assert.equal(options.executablePath, '/bundle/electron.exe');
  assert.deepEqual(options.args.slice(0, 2), ['-r', options.args[1]]);
  assert.match(options.args[1], /playwright-core[\\/]lib[\\/]server[\\/]electron[\\/]loader\.js$/);
  assert.deepEqual(options.args.slice(2), ['/bundle/resources/app', '--user-data-dir=/profile', '--disable-gpu']);
  assert.equal(options.env.ELECTRON_OVERRIDE_DIST_PATH, '/bundle');
});

test('packaged Electron smoke allows a slow first launch on Windows runners', () => {
  assert.equal(DEFAULT_LAUNCH_TIMEOUT_MS, 90000);
  assert.equal(DEFAULT_DASHBOARD_TIMEOUT_MS, 30000);
});

test('packaged Electron smoke accepts automatic local-mode login', () => {
  assert.equal(needsManualSignIn('Signed out'), true);
  assert.equal(needsManualSignIn('Signed in: local-dev@example.com'), false);
});

test('Windows smoke diagnostics expose the failing boundary without secrets', () => {
  const output = formatDiagnostics({
    phase: 'wait for OCR result',
    url: 'file:///C:/bundle/resources/app/index.html',
    resolvedExecutable: 'C:/bundle/electron.exe',
    authBadge: 'Signed in: local-dev@example.com',
    ocrStatus: 'Screen OCR unavailable',
    pageErrors: ['Cannot read properties of null'],
    consoleMessages: ['console.error: OCR failed'],
    requestFailures: ['file:///C:/bundle/resources/app/app.js: net::ERR_FILE_NOT_FOUND'],
    processOutput: { stdout: 'app started', stderr: 'GPU process disabled' },
  });

  assert.match(output, /phase: wait for OCR result/);
  assert.match(output, /resolved-electron: C:\/bundle\/electron\.exe/);
  assert.match(output, /url: file:\/\/\/C:\/bundle\/resources\/app\/index\.html/);
  assert.match(output, /auth: Signed in: local-dev@example\.com/);
  assert.match(output, /ocr: Screen OCR unavailable/);
  assert.match(output, /pageerror: Cannot read properties of null/);
  assert.match(output, /console\.error: OCR failed/);
  assert.match(output, /requestfailed: file:\/\/\/C:\/bundle\/resources\/app\/app\.js/);
  assert.match(output, /stdout: app started/);
  assert.match(output, /stderr: GPU process disabled/);
  assert.doesNotMatch(output, /api-key|Bearer|secret/i);
});
