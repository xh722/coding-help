'use strict';

const fs = require('node:fs');
const path = require('node:path');

const repo = path.resolve(__dirname, '..');

function checkReleaseTag(tag, version = JSON.parse(fs.readFileSync(path.join(repo, 'package.json'), 'utf8')).version) {
  if (arguments.length === 0) tag = process.env.CODING_HELP_RELEASE_TAG || process.env.GITHUB_REF_NAME;
  const expected = `v${version}`;
  if (!tag) throw new Error(`Missing release tag; expected ${expected}.`);
  if (tag !== expected) throw new Error(`Release tag ${tag} does not match package version ${version}; expected ${expected}.`);
  return { tag, version };
}

if (require.main === module) {
  const result = checkReleaseTag();
  console.log(`Release tag verified: ${result.tag} matches package version ${result.version}.`);
}

module.exports = { checkReleaseTag };
