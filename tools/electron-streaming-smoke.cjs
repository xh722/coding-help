'use strict';

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

function createWav(durationMs) {
  const data = Buffer.alloc(Math.floor(16000 * 2 * durationMs / 1000));
  const header = Buffer.alloc(44);
  header.write('RIFF'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(16000, 24); header.writeUInt32LE(32000, 28); header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34); header.write('data', 36); header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

async function startFakeAsr() {
  let requests = 0;
  const server = http.createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/transcribe') { res.writeHead(404); res.end(); return; }
    requests += 1;
    req.resume();
    req.on('end', () => {
      const text = requests === 1 ? 'status explanation' : 'status explanation current implementation';
      const body = JSON.stringify({ text });
      res.writeHead(200, { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) });
      res.end(body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, getRequests: () => requests, endpoint: `http://127.0.0.1:${server.address().port}/transcribe` };
}

async function main() {
  if (process.platform === 'linux' && !process.env.DISPLAY) {
    console.error('NOT VERIFIED: run with a display, for example xvfb-run -a npm run smoke:streaming');
    process.exitCode = 2;
    return;
  }
  const repo = path.resolve(process.env.CODING_HELP_SMOKE_APP_ROOT || path.resolve(__dirname, '..'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-stream-smoke-'));
  for (const name of ['config', 'cache', 'data']) fs.mkdirSync(path.join(root, name));
  const wav = path.join(root, 'stream.wav'); fs.writeFileSync(wav, createWav(5600));
  const fakeAsr = await startFakeAsr();
  const env = { ...process.env, XDG_CONFIG_HOME: path.join(root, 'config'), XDG_CACHE_HOME: path.join(root, 'cache'), XDG_DATA_HOME: path.join(root, 'data'), CODING_HELP_TRANSCRIPTION_URL: fakeAsr.endpoint };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = [repo, `--user-data-dir=${path.join(root, 'profile')}`, '--disable-gpu', '--use-fake-device-for-media-stream'];
  if (process.env.CODING_HELP_SMOKE_NO_SANDBOX === '1') args.push('--no-sandbox');
  let desktop;
  try {
    desktop = await _electron.launch({ executablePath: process.env.CODING_HELP_SMOKE_ELECTRON || require('electron'), args, env, timeout: 20000 });
    const deadline = Date.now() + 15000;
    let page;
    while (!page && Date.now() < deadline) {
      page = desktop.windows().find((window) => window.url().endsWith('/index.html'));
      if (!page) await new Promise((resolve) => setTimeout(resolve, 50));
    }
    assert.ok(page, 'Dashboard did not load');
    await page.locator('#password').fill('local-dev-password');
    await page.locator('#login-form button[type=submit]').click();
    await page.waitForFunction(() => document.getElementById('auth-badge').textContent.startsWith('Signed in:'));
    await desktop.evaluate(({ dialog }, fixture) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [fixture] }); }, wav);
    await page.locator('#audio-file').click();
    await page.waitForFunction(() => document.getElementById('audio-source').textContent.includes('stream.wav'));
    await page.locator('#title').fill('Streaming ASR smoke');
    await page.locator('#start').click();
    await page.locator('#transcript .transcript-partial').waitFor({ state: 'visible', timeout: 12000 });
    assert.equal(await page.locator('#transcript .transcript-partial').count(), 1, 'partial transcript must occupy one live row');
    await page.locator('#stop').click();
    await page.waitForFunction(() => document.getElementById('session-state').textContent === 'Stopped');
    assert.equal(await page.locator('#transcript .transcript-partial').count(), 0, 'final transcript must replace the partial row');
    assert.match(await page.locator('#transcript').textContent(), /status explanation current implementation/);
    assert.ok(fakeAsr.getRequests() >= 2, `expected multiple ASR windows, got ${fakeAsr.getRequests()}`);
    await page.locator('#history-list li').filter({ hasText: 'Streaming ASR smoke' }).click();
    const history = JSON.parse(await page.locator('#history-detail').textContent());
    assert.equal(history.events.some((event) => event.type === 'transcript.partial'), false, 'partial transcript must not be persisted');
    assert.equal(history.events.filter((event) => event.type === 'transcript.final').length, 1);
    console.log(`Electron streaming smoke PASS: partial row replacement, final transcript, ${fakeAsr.getRequests()} ASR windows, final-only history.`);
  } finally {
    if (desktop) await desktop.close();
    await new Promise((resolve) => fakeAsr.server.close(() => resolve()));
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
