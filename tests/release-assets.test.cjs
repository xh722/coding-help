'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
  canonicalizeInstallerManifest,
  expectedReleaseFiles,
  releaseAssetScopes,
  verifyReleaseAssets,
  writeChecksums,
} = require('../tools/release-assets.cjs');

function sha256(contents) {
  return crypto.createHash('sha256').update(contents).digest('hex');
}

function fixtureRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-release-assets-'));
  const windowsBundleManifest = JSON.stringify({
    schemaVersion: 1,
    product: 'InterviewCoder Local Rebuild',
    platform: 'win32-x64',
    sourceRevision: 'a'.repeat(40),
  });
  const files = {
    'interviewcoder-local-rebuild-linux-x64.deb': 'linux package',
    'interviewcoder-local-rebuild-windows-x64.zip': 'windows portable',
    'interviewcoder-local-rebuild-windows-x64-setup.exe': 'windows installer',
    'interviewcoder-local-rebuild-linux-x64.bundle-manifest.json': JSON.stringify({
      schemaVersion: 1,
      product: 'InterviewCoder Local Rebuild',
      platform: 'linux-x64',
      sourceRevision: 'a'.repeat(40),
    }),
    'interviewcoder-local-rebuild-linux-x64.sbom.cdx.json': JSON.stringify({
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
    }),
    'interviewcoder-local-rebuild-windows-x64.bundle-manifest.json': windowsBundleManifest,
    'interviewcoder-local-rebuild-windows-x64.sbom.cdx.json': JSON.stringify({
      bomFormat: 'CycloneDX',
      specVersion: '1.5',
    }),
    'interviewcoder-local-rebuild-windows-x64-setup.manifest.json': JSON.stringify({
      schemaVersion: 1,
      product: 'InterviewCoder Local Rebuild',
      platform: 'win32-x64',
      version: '0.9.4',
      sourceRevision: 'a'.repeat(40),
      bundleManifestSha256: sha256(windowsBundleManifest),
      installer: 'interviewcoder-local-rebuild-windows-x64-setup.exe',
      bytes: 'windows installer'.length,
      sha256: sha256('windows installer'),
    }),
  };
  for (const [file, contents] of Object.entries(files)) fs.writeFileSync(path.join(root, file), contents);
  return root;
}

test('release asset checker validates the complete set and checksum coverage', () => {
  const root = fixtureRoot();
  try {
    assert.deepEqual(Object.keys(expectedReleaseFiles).sort(), fs.readdirSync(root).sort());
    writeChecksums(root);
    const result = verifyReleaseAssets(root, { requireChecksums: true });
    assert.equal(result.files.length, 8);
    assert.equal(result.checksumEntries.length, 8);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('release staging canonicalizes the versioned installer manifest filename', () => {
  const root = fixtureRoot();
  try {
    const input = path.join(root, 'versioned-installer.manifest.json');
    const output = path.join(root, 'interviewcoder-local-rebuild-windows-x64-setup.manifest.json');
    const manifest = JSON.parse(fs.readFileSync(path.join(root, 'interviewcoder-local-rebuild-windows-x64-setup.manifest.json'), 'utf8'));
    manifest.installer = 'interviewcoder-local-rebuild-windows-x64-setup-0.9.4.exe';
    fs.writeFileSync(input, JSON.stringify(manifest));
    canonicalizeInstallerManifest(input, output);
    assert.equal(JSON.parse(fs.readFileSync(output, 'utf8')).installer, path.basename(output).replace('.manifest.json', '.exe'));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('platform release jobs can validate only the assets they stage', () => {
  for (const scope of ['linux', 'windows']) {
    const root = fixtureRoot();
    try {
      for (const file of releaseAssetScopes.all.filter((candidate) => !releaseAssetScopes[scope].includes(candidate))) {
        fs.rmSync(path.join(root, file));
      }
      const result = verifyReleaseAssets(root, { scope });
      assert.deepEqual(result.files, releaseAssetScopes[scope].slice().sort());
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
});

test('release asset checker rejects a missing release asset', () => {
  const root = fixtureRoot();
  try {
    fs.rmSync(path.join(root, 'interviewcoder-local-rebuild-windows-x64.zip'));
    assert.throws(() => verifyReleaseAssets(root), /missing release asset/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('release asset checker rejects a checksum that does not cover the current bytes', () => {
  const root = fixtureRoot();
  try {
    writeChecksums(root);
    const installer = path.join(root, 'interviewcoder-local-rebuild-windows-x64-setup.exe');
    fs.appendFileSync(installer, 'tampered');
    const manifestPath = path.join(root, 'interviewcoder-local-rebuild-windows-x64-setup.manifest.json');
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    manifest.bytes = fs.statSync(installer).size;
    manifest.sha256 = sha256(fs.readFileSync(installer));
    fs.writeFileSync(manifestPath, JSON.stringify(manifest));
    assert.throws(() => verifyReleaseAssets(root, { requireChecksums: true }), /checksum mismatch/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('release asset checker rejects unexpected files', () => {
  const root = fixtureRoot();
  try {
    fs.writeFileSync(path.join(root, 'debug.log'), 'not for release');
    assert.throws(() => verifyReleaseAssets(root), /unexpected release asset/i);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
