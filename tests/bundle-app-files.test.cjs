'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { copyAppFiles } = require('../tools/bundle-app-files.cjs');

function writeFile(root, relative, contents) {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents);
}

test('bundle copies desktop sources and runtime tools without build-only tooling', () => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-app-files-repo-'));
  const appRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-app-files-output-'));
  try {
    writeFile(repo, 'apps/desktop/main/index.cjs', 'desktop');
    writeFile(repo, 'packages/core/auth.cjs', 'core');
    writeFile(repo, 'services/local-api/server.cjs', 'service');
    writeFile(repo, 'tools/local-capability-preflight.cjs', 'capability');
    writeFile(repo, 'tools/screen-ocr-preflight.cjs', 'preflight');
    writeFile(repo, 'tools/screen-ocr-verify.cjs', 'verify');
    writeFile(repo, 'tools/build-linux-bundle.cjs', 'build-only');

    copyAppFiles({ repo, appRoot });

    assert.equal(fs.readFileSync(path.join(appRoot, 'apps/desktop/main/index.cjs'), 'utf8'), 'desktop');
    assert.equal(fs.readFileSync(path.join(appRoot, 'packages/core/auth.cjs'), 'utf8'), 'core');
    assert.equal(fs.readFileSync(path.join(appRoot, 'services/local-api/server.cjs'), 'utf8'), 'service');
    assert.equal(fs.readFileSync(path.join(appRoot, 'tools/local-capability-preflight.cjs'), 'utf8'), 'capability');
    assert.equal(fs.readFileSync(path.join(appRoot, 'tools/screen-ocr-preflight.cjs'), 'utf8'), 'preflight');
    assert.equal(fs.readFileSync(path.join(appRoot, 'tools/screen-ocr-verify.cjs'), 'utf8'), 'verify');
    assert.equal(fs.existsSync(path.join(appRoot, 'tools/build-linux-bundle.cjs')), false);
  } finally {
    fs.rmSync(repo, { recursive: true, force: true });
    fs.rmSync(appRoot, { recursive: true, force: true });
  }
});
