'use strict';

// Real desktop entry/preload/renderer with the local base ASR service and an authorized WAV fixture.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

function resolveExistingPath(value, fallback, label) {
  const selected = path.resolve(value || fallback);
  if (!fs.existsSync(selected)) throw new Error(`${label} is missing: ${selected}`);
  return selected;
}

async function findFreePort(host = '127.0.0.1') {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, host, () => {
      const address = server.address();
      const port = address && typeof address === 'object' ? address.port : null;
      server.close((error) => error ? reject(error) : resolve(port));
    });
  });
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== 'ESRCH'; }
}

async function waitForProcessExit(pid, timeoutMs = 10000) {
  const deadline = Date.now() + timeoutMs;
  while (isProcessAlive(pid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 100));
  return !isProcessAlive(pid);
}

async function main() {
  if (process.platform === 'linux' && !process.env.DISPLAY) {
    console.error('NOT VERIFIED: run with a display, for example xvfb-run -a npm run smoke:asr');
    process.exitCode = 2;
    return;
  }
  const repo = path.resolve(process.env.CODING_HELP_SMOKE_APP_ROOT || path.resolve(__dirname, '..'));
  const model = resolveExistingPath(process.env.CODING_HELP_ASR_SMOKE_MODEL, path.join(repo, '.runtime', 'models', 'manual-base'), 'ASR model');
  const audio = resolveExistingPath(process.env.CODING_HELP_ASR_SMOKE_AUDIO, '/home/fddm/下载/asr-sample.wav', 'ASR audio fixture');
  const python = resolveExistingPath(process.env.CODING_HELP_ASR_SMOKE_PYTHON, path.join(repo, '.runtime', 'asr-venv', 'bin', 'python'), 'ASR Python runtime');
  const port = await findFreePort();
  const server = path.join(repo, 'services', 'local-asr', 'faster_whisper_server.py');
  const downloadRoot = path.join(repo, '.runtime', 'models');
  const asrCommand = [python, server, '--host', '127.0.0.1', '--port', String(port), '--model', model, '--device', 'cpu', '--compute-type', 'int8', '--cpu-threads', '4', '--download-root', downloadRoot];
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-asr-smoke-'));
  for (const name of ['config', 'cache', 'data']) fs.mkdirSync(path.join(root, name));
  const env = {
    ...process.env,
    XDG_CONFIG_HOME: path.join(root, 'config'),
    XDG_CACHE_HOME: path.join(root, 'cache'),
    XDG_DATA_HOME: path.join(root, 'data'),
    WHISPER_MODEL: model,
    WHISPER_MODEL_CACHE: downloadRoot,
    CODING_HELP_ASR_COMMAND: JSON.stringify(asrCommand),
    CODING_HELP_TRANSCRIPTION_URL: `http://127.0.0.1:${port}/transcribe`,
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = [repo, `--user-data-dir=${path.join(root, 'profile')}`, '--disable-gpu'];
  if (process.env.CODING_HELP_SMOKE_NO_SANDBOX === '1') args.push('--no-sandbox');
  let desktop;
  let asrPid = null;
  try {
    desktop = await _electron.launch({ executablePath: process.env.CODING_HELP_SMOKE_ELECTRON || require('electron'), args, env, timeout: 30000 });
    let page;
    const deadline = Date.now() + 20000;
    while (!page && Date.now() < deadline) {
      page = desktop.windows().find((window) => window.url().endsWith('/index.html'));
      if (!page) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(page, 'Dashboard did not load');
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('#login-form').waitFor({ state: 'visible' });
    await page.locator('#password').fill('local-dev-password');
    await page.locator('#login-form button[type=submit]').click();
    await page.waitForFunction(() => document.getElementById('auth-badge').textContent.startsWith('Signed in:'));
    await page.waitForFunction(() => document.getElementById('asr-mode').textContent.includes('Loopback ASR mode'));

    await page.evaluate(() => {
      window.__asrSmokeEvents = [];
      window.localRebuild.onEvent((event) => window.__asrSmokeEvents.push(event));
    });
    await desktop.evaluate(({ dialog }, fixture) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture] });
    }, audio);
    await page.locator('#audio-file').click();
    await page.waitForFunction((fixture) => document.getElementById('audio-source').textContent.includes(fixture), path.basename(audio));
    await page.locator('#title').fill('Real local ASR smoke');
    await page.locator('#start').click();
    await page.waitForFunction(() => document.getElementById('session-state').textContent === 'Active', null, { timeout: 120000 });
    await page.waitForFunction(() => document.getElementById('transcription-label').textContent.includes('LOCAL ASR'), null, { timeout: 120000 });
    const startedStatus = await page.evaluate(() => window.localRebuild.invoke('audio.get-status'));
    asrPid = startedStatus.asrService?.pid || null;
    assert.equal(startedStatus.transcriptionMode, 'local-http');
    assert.equal(startedStatus.asrService?.state, 'ready');
    assert.ok(Number.isInteger(asrPid) && asrPid > 0, `ASR child did not expose a pid: ${JSON.stringify(startedStatus)}`);

    await page.waitForFunction(() => Array.from(document.querySelectorAll('#transcript li')).some((item) => item.dataset.transcriptKind === 'final'), null, { timeout: 120000 });
    const events = await page.evaluate(() => window.__asrSmokeEvents);
    const finalEvent = events.find((event) => event.type === 'transcript.final');
    assert.ok(finalEvent, 'local ASR did not emit transcript.final');
    assert.equal(finalEvent.demo, false, 'real ASR final must not be marked demo');
    assert.ok(typeof finalEvent.text === 'string' && finalEvent.text.trim().length > 5, 'local ASR returned no usable transcript');
    assert.equal(await page.locator('#transcription-label').textContent(), 'LOCAL ASR · loopback');
    assert.equal(await page.locator('#error').isVisible(), false, `desktop reported an error: ${await page.locator('#error').textContent()}`);

    await page.locator('#stop').click();
    await page.waitForFunction(() => document.getElementById('session-state').textContent === 'Stopped', null, { timeout: 30000 });
    await page.locator('#history-refresh').click();
    await page.waitForFunction(() => Array.from(document.querySelectorAll('#history-list li')).some((item) => item.textContent.includes('Real local ASR smoke')), null, { timeout: 30000 });
    await page.locator('#history-list li').filter({ hasText: 'Real local ASR smoke' }).click();
    const history = JSON.parse(await page.locator('#history-detail').textContent());
    assert.ok(history.events.some((event) => event.type === 'transcript.final' && event.demo === false));
    assert.ok(history.events.some((event) => event.type === 'audio.started' && event.source === 'file'));
    assert.ok(history.events.every((event) => !('chunk' in event) && !('data' in event) && !('captureId' in event)));
    assert.ok(!JSON.stringify(history).includes(root));
    assert.deepEqual(errors, []);
    console.log(`Electron ASR smoke PASS: base model transcript (${finalEvent.text.trim().length} chars), LOCAL ASR loopback, history privacy, child pid ${asrPid}.`);
  } finally {
    if (desktop) await desktop.close();
    if (asrPid) assert.equal(await waitForProcessExit(asrPid), true, `ASR child process ${asrPid} survived Electron shutdown`);
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
