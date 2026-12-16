'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { defaultOutput } = require('./build-windows-installer.cjs');

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function checkWindowsInstaller(installer = process.env.CODING_HELP_INSTALLER_FILE || defaultOutput, manifestPath = `${installer}.manifest.json`, expectedRevision = process.env.CODING_HELP_EXPECTED_REVISION, bundle = process.env.CODING_HELP_BUNDLE_DIR) {
  installer = path.resolve(installer);
  manifestPath = path.resolve(manifestPath);
  if (!fs.existsSync(installer)) throw new Error(`Missing Windows installer: ${installer}`);
  if (!fs.existsSync(manifestPath)) throw new Error(`Missing Windows installer manifest: ${manifestPath}`);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.schemaVersion !== 1 || manifest.platform !== 'win32-x64' || manifest.product !== 'InterviewCoder Local Rebuild') throw new Error('Invalid Windows installer manifest.');
  if (expectedRevision && manifest.sourceRevision !== expectedRevision) throw new Error(`Windows installer source revision mismatch: expected ${expectedRevision}, got ${manifest.sourceRevision || 'missing'}.`);
  const stat = fs.statSync(installer);
  if (stat.size !== manifest.bytes || sha256(installer) !== manifest.sha256) throw new Error('Windows installer hash or size does not match its manifest.');
  if (bundle) {
    const bundleManifest = path.join(path.resolve(bundle), 'bundle-manifest.json');
    if (!fs.existsSync(bundleManifest) || sha256(bundleManifest) !== manifest.bundleManifestSha256) throw new Error('Windows installer does not match the bundle manifest.');
  }
  return { ok: true, installer, manifest };
}

if (require.main === module) {
  const result = checkWindowsInstaller(process.argv[2], process.argv[3]);
  console.log(`Windows installer verified: ${result.manifest.bytes} bytes, SHA-256 manifest matches.`);
}

module.exports = { checkWindowsInstaller };
