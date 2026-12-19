'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const expectedReleaseFiles = Object.freeze({
  'interviewcoder-local-rebuild-linux-x64.deb': 'binary',
  'interviewcoder-local-rebuild-windows-x64.zip': 'binary',
  'interviewcoder-local-rebuild-windows-x64-setup.exe': 'binary',
  'interviewcoder-local-rebuild-linux-x64.bundle-manifest.json': 'bundle-manifest',
  'interviewcoder-local-rebuild-linux-x64.sbom.cdx.json': 'sbom',
  'interviewcoder-local-rebuild-windows-x64.bundle-manifest.json': 'bundle-manifest',
  'interviewcoder-local-rebuild-windows-x64.sbom.cdx.json': 'sbom',
  'interviewcoder-local-rebuild-windows-x64-setup.manifest.json': 'installer-manifest',
});

const releaseAssetScopes = Object.freeze({
  linux: Object.freeze(Object.keys(expectedReleaseFiles).filter((file) => file.includes('-linux-'))),
  windows: Object.freeze(Object.keys(expectedReleaseFiles).filter((file) => file.includes('-windows-'))),
  all: Object.freeze(Object.keys(expectedReleaseFiles)),
});

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`Invalid JSON release asset ${path.basename(file)}: ${error.message}`);
  }
}

function assertCommonManifest(manifest, file, platform) {
  if (manifest.schemaVersion !== 1 || manifest.product !== 'InterviewCoder Local Rebuild' || manifest.platform !== platform || typeof manifest.sourceRevision !== 'string' || manifest.sourceRevision.length === 0) {
    throw new Error(`Invalid ${path.basename(file)} release manifest.`);
  }
}

function validateMetadata(root, file, kind) {
  const full = path.join(root, file);
  if (kind === 'bundle-manifest') {
    const platform = file.startsWith('interviewcoder-local-rebuild-linux-') ? 'linux-x64' : 'win32-x64';
    assertCommonManifest(readJson(full), full, platform);
    return;
  }
  if (kind === 'sbom') {
    const sbom = readJson(full);
    if (sbom.bomFormat !== 'CycloneDX' || sbom.specVersion !== '1.5') throw new Error(`Invalid SBOM release asset ${file}.`);
    return;
  }
  if (kind === 'installer-manifest') {
    const manifest = readJson(full);
    const installer = 'interviewcoder-local-rebuild-windows-x64-setup.exe';
    if (manifest.schemaVersion !== 1 || manifest.product !== 'InterviewCoder Local Rebuild' || manifest.platform !== 'win32-x64' || manifest.installer !== installer || !Number.isInteger(manifest.bytes) || manifest.bytes <= 0 || !/^[a-f0-9]{64}$/.test(manifest.sha256) || !/^[a-f0-9]{64}$/.test(manifest.bundleManifestSha256) || typeof manifest.sourceRevision !== 'string' || manifest.sourceRevision.length === 0) {
      throw new Error(`Invalid Windows installer manifest ${file}.`);
    }
    const installerPath = path.join(root, installer);
    const stat = fs.statSync(installerPath);
    if (stat.size !== manifest.bytes || sha256(installerPath) !== manifest.sha256) throw new Error(`Windows installer manifest does not match ${installer}.`);
    const bundleManifest = 'interviewcoder-local-rebuild-windows-x64.bundle-manifest.json';
    if (sha256(path.join(root, bundleManifest)) !== manifest.bundleManifestSha256) throw new Error(`Windows installer manifest does not match ${bundleManifest}.`);
  }
}

function parseChecksums(root) {
  const file = path.join(root, 'SHA256SUMS');
  if (!fs.existsSync(file)) throw new Error('Missing release checksum file: SHA256SUMS');
  const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).filter(Boolean);
  const entries = new Map();
  for (const line of lines) {
    const match = line.match(/^([a-f0-9]{64})  ([^/\\]+)$/);
    if (!match || entries.has(match[2])) throw new Error(`Invalid release checksum entry: ${line}`);
    entries.set(match[2], match[1]);
  }
  const expected = releaseAssetScopes.all.slice().sort();
  if (entries.size !== expected.length || expected.some((file) => !entries.has(file))) throw new Error('SHA256SUMS does not cover the complete release asset set.');
  for (const file of expected) {
    const actual = sha256(path.join(root, file));
    if (entries.get(file) !== actual) throw new Error(`Release checksum mismatch: ${file}`);
  }
  return [...entries].map(([file, checksum]) => ({ file, checksum }));
}

function canonicalizeInstallerManifest(input, output) {
  const manifest = readJson(path.resolve(input));
  const manifestFile = path.basename(output);
  const canonicalInstaller = manifestFile.replace(/\.manifest\.json$/, '.exe');
  if (canonicalInstaller === manifestFile || !canonicalInstaller.endsWith('.exe') || !canonicalInstaller.includes('windows-x64-setup')) throw new Error(`Invalid canonical installer manifest output: ${output}`);
  manifest.installer = canonicalInstaller;
  fs.writeFileSync(path.resolve(output), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

function verifyReleaseAssets(directory, options = {}) {
  const root = path.resolve(directory || process.env.CODING_HELP_RELEASE_DIR || path.join(__dirname, '..', 'dist', 'release'));
  const scope = options.scope || 'all';
  const expected = releaseAssetScopes[scope];
  if (!expected) throw new Error(`Unknown release asset scope: ${scope}`);
  if (!fs.existsSync(root) || !fs.statSync(root).isDirectory()) throw new Error(`Release asset directory is missing: ${root}`);
  const entries = fs.readdirSync(root, { withFileTypes: true });
  const unexpected = entries.filter((entry) => entry.isDirectory() || (!expected.includes(entry.name) && entry.name !== 'SHA256SUMS')).map((entry) => entry.name);
  if (unexpected.length > 0) throw new Error(`Unexpected release asset: ${unexpected.join(', ')}`);
  const missing = expected.filter((file) => !fs.existsSync(path.join(root, file)));
  if (missing.length > 0) throw new Error(`Missing release asset: ${missing.join(', ')}`);
  for (const file of expected) validateMetadata(root, file, expectedReleaseFiles[file]);
  const checksumEntries = options.requireChecksums ? parseChecksums(root) : [];
  return { root, scope, files: expected.slice().sort(), checksumEntries };
}

function writeChecksums(directory) {
  const result = verifyReleaseAssets(directory);
  const output = result.files.map((file) => `${sha256(path.join(result.root, file))}  ${file}`).join('\n') + '\n';
  fs.writeFileSync(path.join(result.root, 'SHA256SUMS'), output);
  return parseChecksums(result.root);
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const canonicalizeIndex = args.indexOf('--canonicalize-installer-manifest');
  if (canonicalizeIndex !== -1) {
    const input = args[canonicalizeIndex + 1];
    const output = args[canonicalizeIndex + 2];
    if (!input || !output) throw new Error('Usage: --canonicalize-installer-manifest <input> <output>');
    canonicalizeInstallerManifest(input, output);
    console.log(`Canonical installer manifest written: ${output}`);
    return;
  }
  const directory = args.find((arg) => !arg.startsWith('--'));
  const scope = args.find((arg) => arg.startsWith('--scope='))?.slice('--scope='.length) || 'all';
  if (args.includes('--write-checksums')) {
    const entries = writeChecksums(directory);
    console.log(`Release checksums written: ${entries.length} files.`);
  } else {
    const result = verifyReleaseAssets(directory, { scope, requireChecksums: args.includes('--verify-checksums') });
    console.log(`Release assets verified: ${result.files.length} files${args.includes('--verify-checksums') ? ', SHA-256 coverage matches' : ''}.`);
  }
}

module.exports = { canonicalizeInstallerManifest, expectedReleaseFiles, parseChecksums, releaseAssetScopes, verifyReleaseAssets, writeChecksums };
