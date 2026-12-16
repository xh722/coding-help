'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { formatDiagnostics } = require('../tools/windows-smoke-diagnostics.cjs');
const { buildSmokeArgs } = require('../tools/electron-windows-smoke.cjs');

test('custom packaged Electron launch preloads the Playwright Electron loader', () => {
  const args = buildSmokeArgs({ appRoot: 'C:/bundle/resources/app', userDataDir: 'C:/profile', loaderPath: 'C:/node_modules/playwright-loader.js' });
  assert.deepEqual(args.slice(0, 2), ['-r', 'C:/node_modules/playwright-loader.js']);
  assert.equal(args[2], 'C:/bundle/resources/app');
  assert.match(args[3], /^--user-data-dir=C:\/profile$/);
});

test('Windows smoke diagnostics expose the failing boundary without secrets', () => {
  const output = formatDiagnostics({
    phase: 'wait for OCR result',
    url: 'file:///C:/bundle/resources/app/index.html',
    authBadge: 'Signed in: local-dev@example.com',
    ocrStatus: 'Screen OCR unavailable',
    pageErrors: ['Cannot read properties of null'],
    consoleMessages: ['console.error: OCR failed'],
    requestFailures: ['file:///C:/bundle/resources/app/app.js: net::ERR_FILE_NOT_FOUND'],
    processOutput: { stdout: 'app started', stderr: 'GPU process disabled' },
  });

  assert.match(output, /phase: wait for OCR result/);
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
