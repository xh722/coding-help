'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const workflow = fs.readFileSync(path.join(__dirname, '..', '.github', 'workflows', 'release.yml'), 'utf8');

test('release workflow locks tag, platform, install, and final publication gates', () => {
  assert.match(workflow, /CODING_HELP_RELEASE_TAG:\s*\$\{\{ github\.ref_name \}\}/);
  assert.match(workflow, /npm run check:release-tag/);
  assert.match(workflow, /node tools\/release-assets\.cjs dist\/release --scope=linux/);
  assert.match(workflow, /node tools\/release-assets\.cjs dist\/release --scope=windows/);
  assert.match(workflow, /--canonicalize-installer-manifest/);
  assert.match(workflow, /node tools\/release-assets\.cjs release-assets --write-checksums/);
  assert.match(workflow, /node tools\/release-assets\.cjs release-assets --verify-checksums/);
  assert.match(workflow, /Install and exercise Windows installer/);
  assert.match(workflow, /Windows installer uninstall left the Electron runtime behind/);
  for (const asset of [
    'interviewcoder-local-rebuild-linux-x64.deb',
    'interviewcoder-local-rebuild-windows-x64.zip',
    'interviewcoder-local-rebuild-windows-x64-setup.exe',
    'interviewcoder-local-rebuild-linux-x64.bundle-manifest.json',
    'interviewcoder-local-rebuild-linux-x64.sbom.cdx.json',
    'interviewcoder-local-rebuild-windows-x64.bundle-manifest.json',
    'interviewcoder-local-rebuild-windows-x64.sbom.cdx.json',
    'interviewcoder-local-rebuild-windows-x64-setup.manifest.json',
  ]) {
    assert.match(workflow, new RegExp(asset.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});
