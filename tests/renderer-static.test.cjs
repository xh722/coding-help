const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const rendererDir = path.join(__dirname, '..', 'apps', 'desktop', 'renderer');

function read(name) {
  return fs.readFileSync(path.join(rendererDir, name), 'utf8');
}

test('dashboard and overlay HTML use a local CSP and local scripts', () => {
  for (const file of ['index.html', 'overlay.html']) {
    const html = read(file);
    assert.match(html, /Content-Security-Policy/i, file);
    assert.match(html, /script[^>]+src=["'](?:\.\/)?[^"']+\.js["']/i, file);
    assert.doesNotMatch(html, /https?:\/\//i, file);
  }
});

test('dashboard renderer uses only the narrow local bridge', () => {
  const app = read('app.js');
  assert.doesNotMatch(app, /\brequire\s*\(/, 'app.js');
  assert.doesNotMatch(app, /ipcRenderer|child_process/, 'app.js');
  assert.match(app, /window\.localRebuild\.invoke/);
  assert.match(app, /window\.localRebuild\.onEvent/);
  assert.match(read('index.html'), /value="local-dev@example\.com"/);
  assert.match(read('index.html'), /id="screenshot-preview"/);
  assert.match(read('index.html'), /id="history-list"/);
  assert.match(read('index.html'), /id="history-detail"/);
  assert.match(read('index.html'), /id="history-export"/);
  assert.match(read('index.html'), /id="history-backup"/);
  assert.match(read('index.html'), /id="history-import"/);
  assert.match(read('index.html'), /id="history-delete"/);
  assert.match(app, /screenshot-preview/);
  assert.match(app, /dataUrl/);
  assert.match(app, /session\.list/);
  assert.match(app, /session\.delete/);
  assert.match(app, /session\.export/);
  assert.match(app, /session\.import/);
  assert.match(app, /JSON\.stringify/);
  assert.match(app, /transcript\.partial/);
  assert.match(app, /audio\.get-system-capabilities/);
  assert.match(read('index.html'), /id="system-audio-check"/);
  assert.match(read('index.html'), /id="capabilities-list"/);
  assert.match(read('index.html'), /transcript-renderer\.js/);
  assert.match(app, /capabilities\.get/);
  assert.match(app, /renderAsrSetup/);
  assert.match(app, /recommendedCommand/);
  assert.match(read('index.html'), /id="asr-setup"/);
  assert.match(read('index.html'), /id="asr-copy-command"/);
  assert.match(app, /transcriptTimeline/);
  assert.match(app, /transcript-partial/);
  assert.match(app, /capture\.ocr-screen/);
  assert.match(app, /screen-ocr-result/);
  assert.match(app, /coding-answer-result/);
  assert.match(app, /coding-answer\.result/);
  assert.match(app, /coding-answer\.started/);
  assert.match(app, /coding-answer\.delta/);
  assert.match(app, /coding-answer\.failed/);
  assert.match(app, /coding-answer-cancel/);
  assert.match(app, /suggestion\.delta/);
  assert.match(app, /suggestion\.cancelled/);
  assert.match(app, /suggestion\.failed/);
  assert.match(app, /suggestion\.fallback/);
  assert.match(app, /Coaching stopped/);
  assert.match(app, /Coaching suggestion unavailable/);
  assert.match(app, /local coaching used/);
  assert.match(read('index.html'), /id="screen-ocr"/);
  assert.match(read('index.html'), /id="screen-ocr-region"/);
  assert.match(read('index.html'), /id="screen-ocr-x"/);
  assert.match(read('index.html'), /id="screen-ocr-width"/);
  assert.match(read('index.html'), /id="screen-ocr-editable"/);
  assert.match(read('index.html'), /id="coding-answer"/);
  assert.match(read('index.html'), /id="coding-answer-code"/);
  assert.match(read('index.html'), /id="coding-answer-copy"/);
  assert.match(app, /capture\.ocr-region/);
  assert.match(app, /coding\.analyze-text/);
  assert.match(app, /navigator\.clipboard/);
  assert.match(read('index.html'), /id="coding-answer-stream"/);
  assert.match(read('index.html'), /id="coding-answer-cancel"/);
  assert.match(read('index.html'), /id="knowledge-import"/);
  assert.match(read('index.html'), /id="knowledge-enabled"/);
  assert.match(read('index.html'), /id="knowledge-list"/);
  assert.match(read('index.html'), /selectable-text PDF/);
  assert.match(read('index.html'), /id="interview-question"/);
  assert.match(read('index.html'), /id="interview-ask"/);
  assert.match(read('index.html'), /id="interview-cancel"/);
  assert.match(app, /knowledge\.list/);
  assert.match(app, /knowledge\.import/);
  assert.match(app, /knowledge\.delete/);
  assert.match(app, /knowledge\.set-enabled/);
  assert.match(app, /interview\.suggest/);
  assert.match(app, /suggestion\.cancel/);
  assert.match(read('index.html'), /aria-keyshortcuts="Control\+Shift\+O"/);
  assert.match(app, /audio\.use-system/);
  assert.match(read('index.html'), /id="audio-system"/);
  assert.match(read('index.html'), /system-audio\.js/);
});

test('overlay renderer uses only the narrow local bridge', () => {
  const overlay = read('overlay.js');
  assert.doesNotMatch(overlay, /\brequire\s*\(/, 'overlay.js');
  assert.doesNotMatch(overlay, /ipcRenderer|child_process/, 'overlay.js');
  assert.match(overlay, /window\.localRebuild\.onEvent/);
  assert.match(overlay, /transcript\.partial/);
  assert.match(overlay, /session\.get-current/);
  assert.match(overlay, /session\.paused|session\.resumed|session\.stopped/);
  assert.match(overlay, /coding-answer\.result/);
  assert.match(overlay, /suggestion\.cancelled/);
  assert.match(overlay, /suggestion\.failed/);
  assert.match(overlay, /suggestion\.fallback/);
});
