'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { renderInstallerScript, buildInstaller } = require('../tools/build-windows-installer.cjs');
const { checkWindowsInstaller } = require('../tools/check-windows-installer.cjs');

function makeBundle(root, revision = 'test-revision') {
  fs.mkdirSync(path.join(root, 'resources', 'app'), { recursive: true });
  fs.writeFileSync(path.join(root, 'electron.exe'), 'electron');
  fs.writeFileSync(path.join(root, 'run.cmd'), 'electron.exe resources\\app');
  fs.writeFileSync(path.join(root, 'resources', 'app', 'package.json'), JSON.stringify({ name: 'interviewcoder-local-rebuild', version: '0.1.4', main: 'apps/desktop/main/index.cjs' }));
  fs.writeFileSync(path.join(root, 'bundle-manifest.json'), JSON.stringify({ schemaVersion: 1, product: 'InterviewCoder Local Rebuild', platform: 'win32-x64', sourceRevision: revision, files: [] }));
}

test('Windows installer script launches embedded app and supports uninstall', () => {
  const script = renderInstallerScript({ bundle: 'C:/bundle', outputDir: 'C:/release', version: '0.1.4' });
  assert.match(script, /Source: "\{#BundleDir\}\\\*"/);
  assert.match(script, /Filename: "\{app\}\\electron\.exe"/);
  assert.match(script, /Parameters: """\{app\}\\resources\\app"""/);
  assert.match(script, /Uninstallable=yes/);
  assert.match(script, /PrivilegesRequired=lowest/);
  assert.match(script, /DefaultDirName=\{localappdata\}\\Programs\\InterviewCoder Local Rebuild/);
  assert.match(script, /\{userdesktop\}/);
});

test('Windows installer build writes a source-bound manifest and checker rejects revision drift', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-installer-test-'));
  const bundle = path.join(root, 'bundle');
  const release = path.join(root, 'release');
  makeBundle(bundle);
  const output = path.join(release, 'interviewcoder-local-rebuild-windows-x64-setup-0.1.4.exe');
  let compiledScript;
  try {
    const result = buildInstaller(bundle, output, {
      compiler: 'fake-iscc',
      runCompiler: (_compiler, scriptPath) => {
        compiledScript = fs.readFileSync(scriptPath, 'utf8');
        fs.mkdirSync(path.dirname(output), { recursive: true });
        fs.writeFileSync(output, 'installer');
      },
    });
    assert.equal(result.output, output);
    assert.match(compiledScript, /InterviewCoder Local Rebuild/);
    const manifest = JSON.parse(fs.readFileSync(`${output}.manifest.json`, 'utf8'));
    assert.equal(checkWindowsInstaller(output, `${output}.manifest.json`, 'test-revision').ok, true);
    assert.throws(() => checkWindowsInstaller(output, `${output}.manifest.json`, 'different-revision'), /source revision mismatch/);
    assert.equal(manifest.sourceRevision, 'test-revision');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
