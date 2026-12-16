'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { defaultOutput, walk } = require('./build-windows-bundle.cjs');

const root = path.resolve(process.argv[2] || process.env.CODING_HELP_BUNDLE_DIR || defaultOutput);
const manifestPath = path.join(root, 'bundle-manifest.json');
if (!fs.existsSync(manifestPath)) throw new Error(`Missing bundle manifest: ${manifestPath}`);
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (manifest.schemaVersion !== 1 || manifest.platform !== 'win32-x64') throw new Error('Unsupported Windows bundle manifest.');
const expectedRevision = process.env.CODING_HELP_EXPECTED_REVISION;
if (expectedRevision && manifest.sourceRevision !== expectedRevision) throw new Error(`Bundle source revision mismatch: expected ${expectedRevision}, got ${manifest.sourceRevision || 'missing'}.`);

for (const required of [
  'electron.exe',
  'run.cmd',
  path.join('resources', 'app', 'package.json'),
  path.join('resources', 'tesseract', 'tesseract.exe'),
  path.join('resources', 'tesseract', 'tessdata', 'chi_sim.traineddata'),
  path.join('resources', 'tesseract', 'tessdata', 'eng.traineddata'),
  'sbom.cdx.json',
]) {
  if (!fs.existsSync(path.join(root, required))) {
    const category = required.startsWith('resources\\tesseract') || required.startsWith('resources/tesseract') ? 'bundled OCR runtime' : 'Windows bundle file';
    throw new Error(`Missing ${category}: ${path.join(root, required)}`);
  }
}
const launcher = fs.readFileSync(path.join(root, 'run.cmd'), 'utf8');
if (!/electron\.exe/i.test(launcher) || !/resources[\\/]app/i.test(launcher)) throw new Error('Windows bundle launcher does not target the embedded app.');

const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'resources', 'app', 'package.json'), 'utf8'));
const sbom = JSON.parse(fs.readFileSync(path.join(root, 'sbom.cdx.json'), 'utf8'));
if (sbom.bomFormat !== 'CycloneDX' || sbom.specVersion !== '1.5' || sbom.metadata?.component?.name !== packageJson.name || sbom.metadata?.component?.version !== packageJson.version || sbom.metadata?.properties?.find((property) => property.name === 'sourceRevision')?.value !== manifest.sourceRevision) {
  throw new Error('Windows bundle SBOM is invalid or does not match the bundle.');
}

const actual = new Set(walk(root).map((file) => path.relative(root, file).split(path.sep).join('/')).filter((file) => file !== 'bundle-manifest.json'));
const listed = new Set();
for (const file of manifest.files) {
  if (listed.has(file.path) || !actual.has(file.path)) throw new Error(`Manifest file mismatch: ${file.path}`);
  listed.add(file.path);
  const full = path.join(root, file.path);
  const stat = fs.statSync(full);
  const digest = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  if (stat.size !== file.bytes || digest !== file.sha256) throw new Error(`Manifest hash mismatch: ${file.path}`);
}
if (listed.size !== actual.size) throw new Error(`Manifest is incomplete: listed ${listed.size}, actual ${actual.size}`);

const forbidden = ['interviewcoder-setup.exe', 'agent-windows.exe', 'libbot_desktop_rs.dll', 'coding-help.zip'];
for (const file of actual) if (forbidden.some((name) => file.toLowerCase().includes(name.toLowerCase()))) throw new Error(`Forbidden original artifact in bundle: ${file}`);
console.log(`Windows bundle verified: ${listed.size} files, SHA-256 manifest matches.`);
