'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { needsManualSignIn } = require('../tools/electron-smoke.cjs');

test('Linux Electron smoke accepts automatic local-mode login', () => {
  assert.equal(needsManualSignIn('Signed out'), true);
  assert.equal(needsManualSignIn('Signed in: local-dev@example.com'), false);
});
