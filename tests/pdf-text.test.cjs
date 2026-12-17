'use strict';

const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const test = require('node:test');

const { extractPdfText } = require('../packages/core/pdf-text.cjs');

function pdfWithStream(stream, dictionary = '') {
  return Buffer.concat([
    Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length 0 ' + dictionary + ' >>\nstream\n'),
    stream,
    Buffer.from('\nendstream\nendobj\n%%EOF\n'),
  ]);
}

test('extracts literal and hex text from a small text PDF', () => {
  const content = Buffer.from([
    'BT',
    '/F1 12 Tf',
    '72 720 Td',
    '(Hello \\(candidate\\)) Tj',
    'T*',
    '<44657369676e2061207175657565> Tj',
    'ET',
  ].join('\n'));

  const text = extractPdfText(pdfWithStream(content));

  assert.match(text, /Hello \(candidate\)/);
  assert.match(text, /Design a queue/);
});

test('extracts text from FlateDecode content streams', () => {
  const content = Buffer.from('BT\n(Use idempotency keys) Tj\nET');
  const compressed = zlib.deflateSync(content);
  const text = extractPdfText(pdfWithStream(compressed, '/Filter /FlateDecode'));

  assert.equal(text, 'Use idempotency keys');
});

test('rejects invalid, encrypted, truncated, and oversized PDF input', () => {
  assert.throws(() => extractPdfText(Buffer.from('not a pdf')), /PDF/i);
  assert.throws(() => extractPdfText(Buffer.from('%PDF-1.4\n/Encrypt 5 0 R')), /encrypted/i);
  assert.throws(() => extractPdfText(Buffer.from('%PDF-1.4\n1 0 obj\nstream\nBT\n(foo) Tj')), /stream|text/i);
  assert.throws(() => extractPdfText(Buffer.alloc(101), { maxBytes: 100 }), /large/i);
});

