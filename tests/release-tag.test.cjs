'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { checkReleaseTag } = require('../tools/check-release-tag.cjs');

test('release tag must exactly match the package version', () => {
  assert.deepEqual(checkReleaseTag('v0.9.4', '0.9.4'), { tag: 'v0.9.4', version: '0.9.4' });
  assert.throws(() => checkReleaseTag('v0.9.3', '0.9.4'), /does not match package version/);
});

test('release tag is required', () => {
  assert.throws(() => checkReleaseTag(undefined, '0.9.4'), /Missing release tag/);
});
