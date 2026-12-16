'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { makeManifest } = require('../tools/build-windows-bundle.cjs');

const repo = path.join(__dirname, '..');

function fixtureBundle() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-windows-bundle-'));
  const files = {
    'electron.exe': 'MZ fixture electron runtime\n',
    'run.cmd': '@echo off\n"%~dp0electron.exe" "%~dp0resources\\app" %*\n',
    'resources/tesseract/tesseract.exe': 'MZ fixture tesseract runtime\n',
    'resources/tesseract/tessdata/chi_sim.traineddata': 'fixture chinese language data\n',
    'resources/tesseract/tessdata/eng.traineddata': 'fixture english language data\n',
    'resources/app/package.json': '{"name":"interviewcoder-local-rebuild","version":"0.1.0","main":"apps/desktop/main/index.cjs"}\n',
    'sbom.cdx.json': JSON.stringify({
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
      metadata: {
        component: { type: 'application', name: 'interviewcoder-local-rebuild', version: '0.1.0' },
        properties: [{ name: 'sourceRevision', value: 'a'.repeat(40) }],
      },
      components: [],
    }) + '\n',
  };
  for (const [relative, contents] of Object.entries(files)) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  }
  const manifest = makeManifest(root, 'a'.repeat(40));
  fs.writeFileSync(path.join(root, 'bundle-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return root;
}

test('Windows bundle manifest uses the portable win32 x64 contract', () => {
  const root = fixtureBundle();
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'bundle-manifest.json'), 'utf8'));
    assert.equal(manifest.platform, 'win32-x64');
    assert.equal(manifest.product, 'InterviewCoder Local Rebuild');
    assert.ok(manifest.files.some((file) => file.path === 'electron.exe'));
    assert.ok(manifest.files.every((file) => /^[a-f0-9]{64}$/.test(file.sha256)));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Windows bundle checker validates a portable bundle and its source revision', () => {
  const root = fixtureBundle();
  try {
    const result = spawnSync(process.execPath, ['tools/check-windows-bundle.cjs', root], {
      cwd: repo,
      env: { ...process.env, CODING_HELP_EXPECTED_REVISION: 'a'.repeat(40) },
      encoding: 'utf8',
    });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Windows bundle checker rejects a changed runtime file', () => {
  const root = fixtureBundle();
  try {
    fs.appendFileSync(path.join(root, 'electron.exe'), 'tampered\n');
    const result = spawnSync(process.execPath, ['tools/check-windows-bundle.cjs', root], {
      cwd: repo,
      env: { ...process.env, CODING_HELP_EXPECTED_REVISION: 'a'.repeat(40) },
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /Manifest hash mismatch: electron\.exe/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Windows bundle checker rejects original native artifacts', () => {
  const root = fixtureBundle();
  try {
    const forbidden = path.join(root, 'resources', 'agent-windows.exe');
    fs.writeFileSync(forbidden, 'not part of this rebuild\n');
    const manifest = makeManifest(root, 'a'.repeat(40));
    fs.writeFileSync(path.join(root, 'bundle-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    const result = spawnSync(process.execPath, ['tools/check-windows-bundle.cjs', root], {
      cwd: repo,
      env: { ...process.env, CODING_HELP_EXPECTED_REVISION: 'a'.repeat(40) },
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /Forbidden original artifact/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('Windows bundle checker rejects a portable bundle without bundled OCR runtime', () => {
  const root = fixtureBundle();
  try {
    fs.rmSync(path.join(root, 'resources', 'tesseract'), { recursive: true, force: true });
    const manifest = makeManifest(root, 'a'.repeat(40));
    fs.writeFileSync(path.join(root, 'bundle-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
    const result = spawnSync(process.execPath, ['tools/check-windows-bundle.cjs', root], {
      cwd: repo,
      env: { ...process.env, CODING_HELP_EXPECTED_REVISION: 'a'.repeat(40) },
      encoding: 'utf8',
    });
    assert.notEqual(result.status, 0);
    assert.match(`${result.stdout}\n${result.stderr}`, /bundled OCR runtime/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
