'use strict';

const fs = require('node:fs');
const path = require('node:path');

const appDirectories = ['apps', 'packages', 'services'];
const appToolFiles = ['local-capability-preflight.cjs', 'screen-ocr-preflight.cjs', 'screen-ocr-verify.cjs'];

function copyAppFiles({ repo, appRoot } = {}) {
  if (!repo || !appRoot) throw new TypeError('repo and appRoot are required');
  fs.mkdirSync(appRoot, { recursive: true });
  for (const directory of appDirectories) {
    fs.cpSync(path.join(repo, directory), path.join(appRoot, directory), { recursive: true, dereference: false });
  }
  const toolsRoot = path.join(appRoot, 'tools');
  fs.mkdirSync(toolsRoot, { recursive: true });
  for (const file of appToolFiles) fs.copyFileSync(path.join(repo, 'tools', file), path.join(toolsRoot, file));
}

module.exports = { appDirectories, appToolFiles, copyAppFiles };
