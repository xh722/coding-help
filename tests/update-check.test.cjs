'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createUpdateChecker,
  isTrustedUpdateUrl,
  UpdateCheckError,
} = require('../packages/core/update-check.cjs');
const { createAppDependencies } = require('../apps/desktop/main/index.cjs');

function response(value, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async json() { return value; },
  };
}

function release(overrides = {}) {
  return {
    tag_name: 'v1.2.0',
    name: 'InterviewCoder 1.2.0',
    body: 'Improved interview workflow.',
    html_url: 'https://github.com/xh722/coding-help/releases/tag/v1.2.0',
    published_at: '2026-12-19T10:00:00Z',
    draft: false,
    prerelease: false,
    assets: [
      {
        name: 'interviewcoder-local-rebuild-linux-x64.deb',
        browser_download_url: 'https://github.com/xh722/coding-help/releases/download/v1.2.0/interviewcoder-local-rebuild-linux-x64.deb',
        size: 1234,
      },
      {
        name: 'interviewcoder-local-rebuild-windows-x64-setup.exe',
        browser_download_url: 'https://github.com/xh722/coding-help/releases/download/v1.2.0/interviewcoder-local-rebuild-windows-x64-setup.exe',
        size: 2345,
      },
      {
        name: 'interviewcoder-local-rebuild-windows-x64.zip',
        browser_download_url: 'https://github.com/xh722/coding-help/releases/download/v1.2.0/interviewcoder-local-rebuild-windows-x64.zip',
        size: 3456,
      },
    ],
    ...overrides,
  };
}

test('update checker reports the matching platform asset and update availability', async () => {
  const checker = createUpdateChecker({
    currentVersion: '1.1.0',
    platform: 'win32',
    arch: 'x64',
    fetchImpl: async () => response(release()),
  });

  assert.deepEqual(await checker.check(), {
    ok: true,
    status: 'update-available',
    currentVersion: '1.1.0',
    latestVersion: '1.2.0',
    tagName: 'v1.2.0',
    name: 'InterviewCoder 1.2.0',
    notes: 'Improved interview workflow.',
    releaseUrl: 'https://github.com/xh722/coding-help/releases/tag/v1.2.0',
    publishedAt: '2026-12-19T10:00:00Z',
    asset: {
      name: 'interviewcoder-local-rebuild-windows-x64-setup.exe',
      url: 'https://github.com/xh722/coding-help/releases/download/v1.2.0/interviewcoder-local-rebuild-windows-x64-setup.exe',
      bytes: 2345,
    },
    portableAsset: {
      name: 'interviewcoder-local-rebuild-windows-x64.zip',
      url: 'https://github.com/xh722/coding-help/releases/download/v1.2.0/interviewcoder-local-rebuild-windows-x64.zip',
      bytes: 3456,
    },
  });
});

test('update checker reports up to date without requiring a platform asset', async () => {
  const checker = createUpdateChecker({
    currentVersion: '1.2.0',
    platform: 'linux',
    arch: 'x64',
    fetchImpl: async () => response(release({ assets: [] })),
  });

  const result = await checker.check();
  assert.equal(result.status, 'up-to-date');
  assert.equal(result.latestVersion, '1.2.0');
  assert.equal(result.asset, null);
});

test('update checker distinguishes an unpublished development build', async () => {
  const checker = createUpdateChecker({
    currentVersion: '1.3.0',
    platform: 'linux',
    arch: 'x64',
    fetchImpl: async () => response(release({ assets: [] })),
  });
  assert.equal((await checker.check()).status, 'newer-than-release');
});

test('update checker rejects draft, prerelease, unsupported platform and untrusted URLs', async () => {
  await assert.rejects(
    createUpdateChecker({ currentVersion: '1.0.0', platform: 'linux', arch: 'x64', fetchImpl: async () => response(release({ prerelease: true })) }).check(),
    (error) => error instanceof UpdateCheckError && error.code === 'UPDATE_NOT_STABLE',
  );
  await assert.rejects(
    createUpdateChecker({ currentVersion: '1.0.0', platform: 'darwin', arch: 'arm64', fetchImpl: async () => response(release()) }).check(),
    (error) => error instanceof UpdateCheckError && error.code === 'UPDATE_UNSUPPORTED_PLATFORM',
  );
  assert.equal(isTrustedUpdateUrl('https://github.com/xh722/coding-help/releases/download/v1.2.0/interviewcoder-local-rebuild-windows-x64-setup.exe'), true);
  assert.equal(isTrustedUpdateUrl('https://evil.example/download/interviewcoder-local-rebuild-windows-x64-setup.exe'), false);
  assert.equal(isTrustedUpdateUrl('https://github.com/xh722/coding-help/releases/download/v1.2.0/evil.exe'), false);
  assert.equal(isTrustedUpdateUrl('javascript:alert(1)'), false);
});

test('update checker maps network and HTTP failures to stable errors', async () => {
  await assert.rejects(
    createUpdateChecker({ currentVersion: '1.0.0', fetchImpl: async () => { throw new Error('network unavailable'); } }).check(),
    (error) => error instanceof UpdateCheckError && error.code === 'UPDATE_NETWORK_FAILED',
  );
  await assert.rejects(
    createUpdateChecker({ currentVersion: '1.0.0', fetchImpl: async () => response({}, 429) }).check(),
    (error) => error instanceof UpdateCheckError && error.code === 'UPDATE_HTTP_ERROR',
  );
});

test('main process exposes update check and only opens trusted release URLs', async (t) => {
  const opened = [];
  const deps = createAppDependencies({
    version: '1.1.0',
    platform: 'linux',
    arch: 'x64',
    updateFetch: async () => response(release()),
    electron: { shell: { openExternal: async (url) => { opened.push(url); } } },
  });
  t.after(() => deps.shutdown());
  const context = { source: 'renderer', windowId: 1 };

  const result = await deps.router.dispatch('update.check', {}, context);
  assert.equal(result.status, 'update-available');
  assert.equal(result.asset.name, 'interviewcoder-local-rebuild-linux-x64.deb');
  assert.deepEqual(await deps.router.dispatch('update.open-download', { url: result.asset.url }, context), { ok: true });
  assert.deepEqual(opened, [result.asset.url]);
  const rejected = await deps.router.dispatch('update.open-download', { url: 'https://evil.example/update.exe' }, context);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'UPDATE_INVALID_URL');
});
