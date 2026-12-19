'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');
const { formatDiagnostics } = require('./windows-smoke-diagnostics.cjs');

const DEFAULT_LAUNCH_TIMEOUT_MS = 90000;
const DEFAULT_DASHBOARD_TIMEOUT_MS = 30000;

function appendOutput(target, key, chunk) {
  const value = String(chunk || '');
  target[key] = `${target[key]}${value}`.slice(-8000);
}

function isDashboard(window) {
  const url = window.url();
  try { return new URL(url).pathname.toLowerCase().endsWith('/index.html'); } catch { return url.toLowerCase().endsWith('/index.html'); }
}

function needsManualSignIn(authBadge) {
  return !String(authBadge || '').trim().startsWith('Signed in:');
}

function buildSmokeArgs({ appRoot, userDataDir } = {}) {
  if (!appRoot || !userDataDir) throw new TypeError('appRoot and userDataDir are required');
  return [appRoot, `--user-data-dir=${userDataDir}`, '--disable-gpu'];
}

function buildSmokeEnv({ executablePath, baseEnv = process.env } = {}) {
  if (!executablePath) throw new TypeError('executablePath is required');
  const env = { ...baseEnv, ELECTRON_OVERRIDE_DIST_PATH: path.dirname(path.resolve(executablePath)) };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
}

function setPackagedElectronOverride(executablePath) {
  if (!executablePath) throw new TypeError('executablePath is required');
  const previous = process.env.ELECTRON_OVERRIDE_DIST_PATH;
  process.env.ELECTRON_OVERRIDE_DIST_PATH = path.dirname(path.resolve(executablePath));
  return () => {
    if (previous === undefined) delete process.env.ELECTRON_OVERRIDE_DIST_PATH;
    else process.env.ELECTRON_OVERRIDE_DIST_PATH = previous;
  };
}

function resolvePlaywrightElectronLoader() {
  return path.join(path.dirname(require.resolve('playwright-core')), 'lib', 'server', 'electron', 'loader.js');
}

function buildSmokeLaunchOptions({ executablePath, appRoot, userDataDir } = {}) {
  const args = buildSmokeArgs({ appRoot, userDataDir });
  return {
    executablePath,
    args: ['-r', resolvePlaywrightElectronLoader(), ...args],
    env: buildSmokeEnv({ executablePath }),
  };
}

function resolvePackagedElectron(executablePath) {
  const restore = setPackagedElectronOverride(executablePath);
  try {
    const electronModule = require.resolve('electron/index.js');
    delete require.cache[electronModule];
    return require(electronModule);
  } finally {
    restore();
  }
}

async function readPageState(page) {
  if (!page) return {};
  async function text(selector) {
    try { return (await page.locator(selector).textContent())?.trim() || ''; } catch { return ''; }
  }
  let ocrButtonDisabled = '';
  try { ocrButtonDisabled = String(await page.locator('#screen-ocr').isDisabled()); } catch {}
  return { url: page.url(), authBadge: await text('#auth-badge'), ocrStatus: await text('#screen-ocr-status'), ocrButtonDisabled };
}

function attachPageDiagnostics(page, state) {
  page.on('pageerror', (error) => state.pageErrors.push(error.message));
  page.on('console', (message) => state.consoleMessages.push(`${message.type()}: ${message.text()}`));
  page.on('requestfailed', (request) => state.requestFailures.push(`${request.url()}: ${request.failure()?.errorText || 'unknown failure'}`));
  page.on('crash', () => state.pageErrors.push('renderer process crashed'));
}

async function runSmoke({
  electronApi = _electron,
  appRoot = process.env.CODING_HELP_SMOKE_APP_ROOT || path.resolve(__dirname, '..'),
  executablePath = process.env.CODING_HELP_SMOKE_ELECTRON || require('electron'),
  launchTimeoutMs = DEFAULT_LAUNCH_TIMEOUT_MS,
  dashboardTimeoutMs = DEFAULT_DASHBOARD_TIMEOUT_MS,
} = {}) {
  const repo = path.resolve(appRoot);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-windows-smoke-'));
  const launchOptions = buildSmokeLaunchOptions({ executablePath, appRoot: repo, userDataDir: path.join(root, 'profile') });
  const state = { phase: 'prepare launch', appRoot: repo, executablePath, args: launchOptions.args, pageErrors: [], consoleMessages: [], requestFailures: [], processOutput: { stdout: '', stderr: '' } };
  let desktop;
  try {
    state.resolvedExecutable = resolvePackagedElectron(executablePath);
    state.phase = 'launch Electron';
    desktop = await electronApi.launch({ ...launchOptions, timeout: launchTimeoutMs });
    const child = typeof desktop.process === 'function' ? desktop.process() : null;
    child?.stdout?.on('data', (chunk) => appendOutput(state.processOutput, 'stdout', chunk));
    child?.stderr?.on('data', (chunk) => appendOutput(state.processOutput, 'stderr', chunk));

    state.phase = 'find dashboard';
    let page;
    const deadline = Date.now() + dashboardTimeoutMs;
    while (!page && Date.now() < deadline) {
      page = desktop.windows().find(isDashboard);
      if (!page) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(page, 'Windows dashboard did not load');
    attachPageDiagnostics(page, state);

    state.phase = 'wait for login form';
    await page.locator('#login-form').waitFor({ state: 'visible' });
    state.phase = 'sign in';
    if (needsManualSignIn(await page.locator('#auth-badge').textContent())) {
      await page.locator('#email').fill('local-dev@example.com');
      await page.locator('#password').fill('local-dev-password');
      await page.locator('#login-form button[type=submit]').click();
    }
    await page.waitForFunction(() => document.getElementById('auth-badge').textContent.startsWith('Signed in:'), null, { timeout: 10000 });
    state.phase = 'verify model settings';
    assert.equal(await page.locator('#model-endpoint').isVisible(), true);
    state.phase = 'trigger OCR';
    await page.locator('#screen-ocr').click();
    state.phase = 'wait for OCR result';
    await page.waitForFunction(() => {
      const status = document.getElementById('screen-ocr-status')?.textContent || '';
      return status && status !== 'Ready' && status !== 'Recognizing primary display';
    }, null, { timeout: 10000 });
    assert.ok((await page.locator('#screen-ocr-status').textContent()).trim().length > 0);
    assert.deepEqual(state.pageErrors, []);
    console.log('Windows Electron smoke PASS: packaged dashboard/login/model settings/OCR status.');
  } catch (error) {
    const page = desktop?.windows?.().find(isDashboard);
    const diagnostic = formatDiagnostics({ ...state, ...(await readPageState(page)), error: error.stack || error.message });
    console.error(`Windows Electron smoke FAILED\n${diagnostic}`);
    throw error;
  } finally {
    if (desktop) {
      try { await desktop.close(); } catch {}
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

async function main() {
  await runSmoke();
}

if (require.main === module) main().catch((error) => { console.error(error); process.exitCode = 1; });

module.exports = { DEFAULT_DASHBOARD_TIMEOUT_MS, DEFAULT_LAUNCH_TIMEOUT_MS, buildSmokeArgs, buildSmokeEnv, buildSmokeLaunchOptions, isDashboard, needsManualSignIn, readPageState, resolvePackagedElectron, runSmoke, setPackagedElectronOverride };
