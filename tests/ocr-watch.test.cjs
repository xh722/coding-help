'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createOcrWatch, normalizeOcrText } = require('../packages/core/ocr-watch.cjs');

class FakeTimer {
  constructor() {
    this.nextId = 1;
    this.pending = new Map();
  }

  setTimeout(callback, delay) {
    const id = this.nextId++;
    this.pending.set(id, { callback, delay });
    return id;
  }

  clearTimeout(id) {
    this.pending.delete(id);
  }

  async fireNext() {
    const [id, entry] = this.pending.entries().next().value || [];
    if (!entry) return false;
    this.pending.delete(id);
    await entry.callback();
    return true;
  }
}

test('OCR watch normalizes whitespace before comparing screen text', () => {
  assert.equal(normalizeOcrText('  Two\n\n sum\tinput  '), 'Two sum input');
  assert.equal(normalizeOcrText(null), '');
});

test('OCR watch analyzes the first non-empty text and ignores unchanged OCR', async () => {
  const timer = new FakeTimer();
  const events = [];
  const changed = [];
  const results = [
    { ok: true, text: 'Two\nSum', language: 'eng', chars: 7 },
    { ok: true, text: ' Two Sum ', language: 'eng', chars: 8 },
    { ok: true, text: 'Three Sum', language: 'eng', chars: 9 },
  ];
  const watch = createOcrWatch({
    timer,
    run: async () => results.shift(),
    onEvent: (event) => events.push(event),
    onChanged: async (result) => changed.push(result.text),
  });

  const started = watch.start({ displayId: 'display-1', intervalMs: 2500 });
  assert.equal(started.running, true);
  assert.equal(started.intervalMs, 2500);

  await watch.poll();
  await watch.poll();
  await watch.poll();

  assert.deepEqual(changed, ['Two Sum', 'Three Sum']);
  assert.equal(events.filter((event) => event.type === 'ocr-watch.changed').length, 2);
  assert.equal(events.filter((event) => event.type === 'ocr-watch.unchanged').length, 1);
  assert.equal(timer.pending.size, 1);
});

test('OCR watch keeps running after a failed OCR attempt and does not commit empty text', async () => {
  const timer = new FakeTimer();
  const events = [];
  const changed = [];
  const results = [
    { ok: false, error: { code: 'OCR_TIMEOUT' } },
    { ok: true, text: 'Valid question', language: 'eng', chars: 14 },
    { ok: true, text: '   ', language: 'eng', chars: 0 },
  ];
  const watch = createOcrWatch({
    timer,
    run: async () => results.shift(),
    onEvent: (event) => events.push(event),
    onChanged: async (result) => changed.push(result.text),
  });
  watch.start({ displayId: 'display-1' });

  await watch.poll();
  await watch.poll();
  await watch.poll();

  assert.deepEqual(changed, ['Valid question']);
  assert.equal(events.some((event) => event.type === 'ocr-watch.failed' && event.code === 'OCR_TIMEOUT'), true);
  assert.equal(events.some((event) => event.type === 'ocr-watch.empty'), true);
  assert.equal(watch.status().running, true);
});

test('OCR watch keeps the last non-empty question across transient empty OCR', async () => {
  const timer = new FakeTimer();
  const changed = [];
  const results = [
    { ok: true, text: 'Same question', language: 'eng', chars: 13 },
    { ok: true, text: '   ', language: 'eng', chars: 0 },
    { ok: true, text: ' Same\nquestion ', language: 'eng', chars: 13 },
  ];
  const watch = createOcrWatch({
    timer,
    run: async () => results.shift(),
    onEvent: () => {},
    onChanged: async (result) => changed.push(result.text),
  });
  watch.start({ displayId: 'display-1' });

  await watch.poll();
  await watch.poll();
  await watch.poll();

  assert.deepEqual(changed, ['Same question']);
});

test('OCR watch stop cancels pending scheduling and ignores a late result', async () => {
  const timer = new FakeTimer();
  const events = [];
  const changed = [];
  let resolveRun;
  const watch = createOcrWatch({
    timer,
    run: () => new Promise((resolve) => { resolveRun = resolve; }),
    onEvent: (event) => events.push(event),
    onChanged: async (result) => changed.push(result.text),
  });
  watch.start({ displayId: 'display-1' });
  const pending = watch.poll();
  const stopped = watch.stop();
  resolveRun({ ok: true, text: 'late answer', language: 'eng', chars: 11 });
  await pending;

  assert.equal(stopped.running, false);
  assert.equal(timer.pending.size, 0);
  assert.deepEqual(changed, []);
  assert.equal(events.at(-1).type, 'ocr-watch.stopped');
});

test('OCR watch validates bounded intervals and requires a runner', () => {
  assert.throws(() => createOcrWatch(), /run function/);
  const watch = createOcrWatch({ run: async () => ({ ok: true, text: 'x' }) });
  assert.throws(() => watch.start({ intervalMs: 999 }), /interval/i);
  assert.throws(() => watch.start({ intervalMs: 30001 }), /interval/i);
});
