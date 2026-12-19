'use strict';

const { compareVersions } = require('./update.cjs');

const DEFAULT_UPDATE_ENDPOINT = 'https://api.github.com/repos/xh722/coding-help/releases/latest';
const RELEASE_HOST = 'github.com';
const RELEASE_REPOSITORY = '/xh722/coding-help';
const UPDATE_TIMEOUT_MS = 10000;
const ASSET_NAMES = Object.freeze({
  linux: Object.freeze({ primary: 'interviewcoder-local-rebuild-linux-x64.deb', portable: null }),
  win32: Object.freeze({ primary: 'interviewcoder-local-rebuild-windows-x64-setup.exe', portable: 'interviewcoder-local-rebuild-windows-x64.zip' }),
});

class UpdateCheckError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'UpdateCheckError';
    this.code = code;
  }
}

function fail(code, message) { throw new UpdateCheckError(code, message); }

function normalizedVersion(value) {
  const version = String(value || '').trim().replace(/^v/, '');
  if (!version) fail('UPDATE_INVALID_VERSION', 'Application version is invalid.');
  try { compareVersions(version, version); } catch { fail('UPDATE_INVALID_VERSION', 'Application version is invalid.'); }
  return version;
}

function platformAssets(platform, arch) {
  if (arch !== 'x64' || !ASSET_NAMES[platform]) fail('UPDATE_UNSUPPORTED_PLATFORM', 'Updates are not available for this platform.');
  return ASSET_NAMES[platform];
}

function isTrustedUpdateUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== RELEASE_HOST || url.search || url.hash) return false;
    if (url.pathname === `${RELEASE_REPOSITORY}/releases/latest`) return true;
    if (new RegExp(`^${RELEASE_REPOSITORY}/releases/tag/v[0-9A-Za-z.-]+$`).test(url.pathname)) return true;
    const downloadPattern = new RegExp(`^${RELEASE_REPOSITORY}/releases/download/v[0-9A-Za-z.-]+/(interviewcoder-local-rebuild-(?:linux-x64\\.deb|windows-x64-setup\\.exe|windows-x64\\.zip))$`);
    return downloadPattern.test(url.pathname);
  } catch {
    return false;
  }
}

function assetInfo(asset, expectedName) {
  if (!asset || asset.name !== expectedName || !isTrustedUpdateUrl(asset.browser_download_url)) return null;
  return {
    name: asset.name,
    url: asset.browser_download_url,
    bytes: Number.isSafeInteger(asset.size) && asset.size >= 0 ? asset.size : null,
  };
}

function parseRelease(value, { currentVersion, platform, arch }) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('UPDATE_INVALID_RESPONSE', 'Update service returned an invalid release.');
  if (value.draft === true || value.prerelease === true) fail('UPDATE_NOT_STABLE', 'The latest release is not a stable release.');
  const latestVersion = normalizedVersion(String(value.tag_name || '').replace(/^v/, ''));
  const releaseUrl = typeof value.html_url === 'string' && isTrustedUpdateUrl(value.html_url) ? value.html_url : null;
  if (!releaseUrl) fail('UPDATE_INVALID_RESPONSE', 'Update release URL is invalid.');
  const assets = platformAssets(platform, arch);
  const list = Array.isArray(value.assets) ? value.assets : [];
  const primary = assetInfo(list.find((asset) => asset?.name === assets.primary), assets.primary);
  const portable = assets.portable ? assetInfo(list.find((asset) => asset?.name === assets.portable), assets.portable) : null;
  const comparison = compareVersions(latestVersion, currentVersion);
  const result = {
    ok: true,
    status: comparison > 0 ? 'update-available' : comparison === 0 ? 'up-to-date' : 'newer-than-release',
    currentVersion,
    latestVersion,
    tagName: `v${latestVersion}`,
    name: typeof value.name === 'string' && value.name.trim() ? value.name.trim().slice(0, 240) : `Version ${latestVersion}`,
    notes: typeof value.body === 'string' ? value.body.slice(0, 6000) : '',
    releaseUrl,
    publishedAt: typeof value.published_at === 'string' ? value.published_at : null,
    asset: primary,
    portableAsset: portable,
  };
  if (result.status === 'update-available' && !primary) fail('UPDATE_ASSET_MISSING', 'No compatible installer was found for this platform.');
  return Object.freeze(result);
}

function createUpdateChecker({
  currentVersion,
  platform = process.platform,
  arch = process.arch,
  endpoint = DEFAULT_UPDATE_ENDPOINT,
  fetchImpl = globalThis.fetch,
  timeoutMs = UPDATE_TIMEOUT_MS,
} = {}) {
  const normalizedCurrentVersion = normalizedVersion(currentVersion);
  let endpointUrl;
  try {
    endpointUrl = new URL(endpoint);
    if (endpointUrl.protocol !== 'https:') throw new Error('protocol');
  } catch {
    fail('UPDATE_INVALID_ENDPOINT', 'Update endpoint must use HTTPS.');
  }
  if (typeof fetchImpl !== 'function') fail('UPDATE_NETWORK_UNAVAILABLE', 'Update checks are unavailable.');
  return {
    async check() {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
      let response;
      try {
        response = await fetchImpl(endpointUrl.href, {
          headers: { accept: 'application/vnd.github+json' },
          signal: controller?.signal,
        });
      } catch (error) {
        if (timer) clearTimeout(timer);
        if (error?.name === 'AbortError') fail('UPDATE_TIMEOUT', 'Update check timed out.');
        fail('UPDATE_NETWORK_FAILED', 'Unable to reach the update service.');
      }
      if (timer) clearTimeout(timer);
      if (!response || response.ok !== true) fail('UPDATE_HTTP_ERROR', 'Update service returned an error.');
      let value;
      try { value = await response.json(); } catch { fail('UPDATE_INVALID_RESPONSE', 'Update service returned invalid JSON.'); }
      return parseRelease(value, { currentVersion: normalizedCurrentVersion, platform, arch });
    },
  };
}

module.exports = {
  DEFAULT_UPDATE_ENDPOINT,
  UpdateCheckError,
  createUpdateChecker,
  isTrustedUpdateUrl,
  parseRelease,
};
