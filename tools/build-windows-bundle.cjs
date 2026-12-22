'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { createSbom } = require('./generate-sbom.cjs');
const { copyAppFiles } = require('./bundle-app-files.cjs');

const repo = path.resolve(__dirname, '..');
const defaultOutput = path.join(repo, 'dist', 'interviewcoder-local-rebuild-windows-x64');
const requiredOcrFiles = [
  path.join('tesseract.exe'),
  path.join('tessdata', 'chi_sim.traineddata'),
  path.join('tessdata', 'eng.traineddata'),
];

function walk(root) {
  const files = [];
  function visit(current) {
    for (const entry of fs.readdirSync(current, { withFileTypes: true }).sort((left, right) => left.name.localeCompare(right.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) visit(full);
      else if (entry.isFile()) files.push(full);
    }
  }
  visit(root);
  return files;
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function makeManifest(root, sourceRevision) {
  const files = walk(root).map((file) => ({
    path: path.relative(root, file).split(path.sep).join('/'),
    bytes: fs.statSync(file).size,
    sha256: sha256(file),
  })).filter((file) => file.path !== 'bundle-manifest.json');
  return {
    schemaVersion: 1,
    product: 'InterviewCoder Local Rebuild',
    platform: 'win32-x64',
    sourceRevision,
    electronVersion: process.versions.electron || require('electron/package.json').version,
    files,
  };
}

function sourceRevision() {
  try {
    return execFileSync('git', ['-C', repo, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'working-tree';
  }
}

function findTesseractRuntime() {
  const candidates = [
    process.env.CODING_HELP_TESSERACT_DIR,
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Tesseract-OCR') : null,
    process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Tesseract-OCR') : null,
  ].filter(Boolean).map((candidate) => path.resolve(candidate));
  for (const candidate of candidates) {
    if (requiredOcrFiles.every((file) => fs.existsSync(path.join(candidate, file)))) return candidate;
  }
  throw new Error('Windows Tesseract runtime with chi_sim and eng language data is required. Set CODING_HELP_TESSERACT_DIR.');
}

function copyTesseractRuntime(source, destination) {
  fs.rmSync(destination, { recursive: true, force: true });
  fs.mkdirSync(destination, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (entry.name.toLowerCase() === 'tessdata' && entry.isDirectory()) {
      const tessdata = path.join(destination, 'tessdata');
      fs.mkdirSync(tessdata, { recursive: true });
      for (const language of ['chi_sim.traineddata', 'eng.traineddata', 'osd.traineddata']) {
        const input = path.join(source, 'tessdata', language);
        if (fs.existsSync(input)) fs.copyFileSync(input, path.join(tessdata, language));
      }
      continue;
    }
    if (entry.isFile()) fs.copyFileSync(path.join(source, entry.name), path.join(destination, entry.name));
  }
  for (const required of requiredOcrFiles) {
    if (!fs.existsSync(path.join(destination, required))) throw new Error(`Tesseract runtime copy is missing ${required}.`);
  }
}

function build(output = process.env.CODING_HELP_BUNDLE_DIR || defaultOutput) {
  output = path.resolve(output);
  fs.rmSync(output, { recursive: true, force: true });
  fs.mkdirSync(output, { recursive: true });

  const electronEntry = require.resolve('electron');
  const runtime = path.join(path.dirname(electronEntry), 'dist');
  if (!fs.existsSync(path.join(runtime, 'electron.exe'))) {
    throw new Error(`Windows Electron runtime is missing at ${runtime}`);
  }
  fs.cpSync(runtime, output, { recursive: true, dereference: false });

  const appRoot = path.join(output, 'resources', 'app');
  copyAppFiles({ repo, appRoot });

  const tesseractSource = findTesseractRuntime();
  copyTesseractRuntime(tesseractSource, path.join(output, 'resources', 'tesseract'));

  const packageJson = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8'));
  fs.writeFileSync(
    path.join(appRoot, 'package.json'),
    JSON.stringify({ name: packageJson.name, version: packageJson.version, private: true, main: packageJson.main }, null, 2) + '\n',
  );

  const launcher = [
    '@echo off',
    'setlocal',
    'set "ROOT=%~dp0"',
    'if not exist "%ROOT%electron.exe" (',
    '  echo Electron runtime is missing from this folder.',
    '  exit /b 1',
    ')',
    '"%ROOT%electron.exe" "%ROOT%resources\\app" %*',
    'endlocal',
    '',
  ].join('\r\n');
  fs.writeFileSync(path.join(output, 'run.cmd'), launcher);
  fs.writeFileSync(path.join(output, 'README-WINDOWS.txt'), [
    'InterviewCoder Local Rebuild — Windows x64 portable build',
    '',
    '1. Extract this folder to a writable location.',
    '2. Double-click run.cmd to start the application; no Node.js, npm or Python installation is required.',
    '3. The app enters local mode automatically; if needed, use Continue in local mode, then open MODEL API / Connect your model profiles.',
    '4. Enter endpoint and model name for the Interview and Coding profiles, test each connection, and save the profiles.',
    '5. Configure Transcription only when remote audio transcription is needed.',
    '6. Use Recognize & solve after OCR has detected a coding problem; use Focused OCR for a smaller screen region.',
    '',
    'This portable build is unsigned. If SmartScreen warns, verify the Release SHA256SUMS before choosing Run anyway.',
    'Keep the folder together and do not delete electron.exe, resources, or run.cmd.',
    'API keys, sessions, knowledge documents, and career data stay in the current Windows user profile.',
    'Detailed Windows setup and troubleshooting: https://github.com/xh722/coding-help/blob/main/docs/windows-first-run.md',
    '',
  ].join('\r\n'));

  const revision = sourceRevision();
  fs.writeFileSync(
    path.join(output, 'sbom.cdx.json'),
    `${JSON.stringify(createSbom({
      packageJson,
      packageLock: JSON.parse(fs.readFileSync(path.join(repo, 'package-lock.json'), 'utf8')),
      sourceRevision: revision,
    }), null, 2)}\n`,
  );
  const manifest = makeManifest(output, revision);
  fs.writeFileSync(path.join(output, 'bundle-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  return { output, manifest, appRoot };
}

if (require.main === module) {
  const result = build(process.argv[2]);
  console.log(`Windows bundle created: ${result.output}`);
  console.log(`Manifest files: ${result.manifest.files.length}`);
  console.log(`Electron: ${result.manifest.electronVersion}`);
}

module.exports = { build, copyTesseractRuntime, findTesseractRuntime, makeManifest, walk, defaultOutput };
