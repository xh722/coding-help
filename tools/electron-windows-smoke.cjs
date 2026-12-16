'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { _electron } = require('playwright-core');

async function main() {
  const repo = path.resolve(process.env.CODING_HELP_SMOKE_APP_ROOT || path.resolve(__dirname, '..'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'coding-help-windows-smoke-'));
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = [repo, `--user-data-dir=${path.join(root, 'profile')}`, '--disable-gpu'];
  let desktop;
  try {
    desktop = await _electron.launch({ executablePath: process.env.CODING_HELP_SMOKE_ELECTRON || require('electron'), args, env, timeout: 30000 });
    let page;
    const deadline = Date.now() + 20000;
    while (!page && Date.now() < deadline) {
      page = desktop.windows().find((window) => window.url().endsWith('/index.html'));
      if (!page) await new Promise((resolve) => setTimeout(resolve, 100));
    }
    assert.ok(page, 'Windows dashboard did not load');
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.locator('#login-form').waitFor({ state: 'visible' });
    await page.locator('#password').fill('local-dev-password');
    await page.locator('#login-form button[type=submit]').click();
    await page.waitForFunction(() => document.getElementById('auth-badge').textContent.startsWith('Signed in:'));
    assert.equal(await page.locator('#model-endpoint').isVisible(), true);
    await page.locator('#screen-ocr').click();
    await page.waitForFunction(() => {
      const status = document.getElementById('screen-ocr-status')?.textContent || '';
      return status && status !== 'Ready' && status !== 'Recognizing primary display';
    }, null, { timeout: 10000 });
    assert.ok((await page.locator('#screen-ocr-status').textContent()).trim().length > 0);
    assert.deepEqual(errors, []);
    console.log('Windows Electron smoke PASS: packaged dashboard/login/model settings/OCR status.');
  } finally {
    if (desktop) await desktop.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
