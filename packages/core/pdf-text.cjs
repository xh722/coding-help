'use strict';

const zlib = require('node:zlib');

const DEFAULT_MAX_PDF_BYTES = 20 * 1024 * 1024;
const DEFAULT_MAX_TEXT_CHARS = 200000;

function asBuffer(value) {
  if (Buffer.isBuffer(value)) return value;
  if (value instanceof Uint8Array) return Buffer.from(value);
  throw new TypeError('PDF input must be a Buffer or Uint8Array.');
}

function isWhiteSpace(value) {
  return value === 0 || value === 9 || value === 10 || value === 12 || value === 13 || value === 32;
}

function skipLineBreak(buffer, offset) {
  if (buffer[offset] === 13 && buffer[offset + 1] === 10) return offset + 2;
  if (buffer[offset] === 10 || buffer[offset] === 13) return offset + 1;
  return offset;
}

function parseLiteralString(buffer, start) {
  const bytes = [];
  let depth = 1;
  let index = start + 1;
  while (index < buffer.length) {
    const value = buffer[index];
    if (value === 40) {
      depth += 1;
      bytes.push(value);
      index += 1;
      continue;
    }
    if (value === 41) {
      depth -= 1;
      if (depth === 0) return { value: Buffer.from(bytes), next: index + 1 };
      bytes.push(value);
      index += 1;
      continue;
    }
    if (value !== 92) {
      bytes.push(value);
      index += 1;
      continue;
    }
    index += 1;
    if (index >= buffer.length) break;
    const escaped = buffer[index];
    const escapes = new Map([[110, 10], [114, 13], [116, 9], [98, 8], [102, 12]]);
    if (escapes.has(escaped)) {
      bytes.push(escapes.get(escaped));
      index += 1;
      continue;
    }
    if (escaped === 10 || escaped === 13) {
      index = skipLineBreak(buffer, index);
      continue;
    }
    if (escaped >= 48 && escaped <= 55) {
      let octal = escaped - 48;
      index += 1;
      for (let count = 1; count < 3 && index < buffer.length; count += 1) {
        const digit = buffer[index];
        if (digit < 48 || digit > 55) break;
        octal = (octal * 8) + digit - 48;
        index += 1;
      }
      bytes.push(octal & 0xff);
      continue;
    }
    bytes.push(escaped);
    index += 1;
  }
  throw new Error('PDF literal string is truncated.');
}

function parseHexString(buffer, start) {
  const bytes = [];
  let high = null;
  let index = start + 1;
  for (; index < buffer.length; index += 1) {
    const value = buffer[index];
    if (value === 62) return { value: Buffer.from(bytes), next: index + 1 };
    if (isWhiteSpace(value)) continue;
    const character = String.fromCharCode(value);
    const digit = Number.parseInt(character, 16);
    if (!Number.isInteger(digit)) throw new Error('PDF hex string is invalid.');
    if (high === null) high = digit;
    else {
      bytes.push((high << 4) | digit);
      high = null;
    }
  }
  throw new Error('PDF hex string is truncated.');
}

function skipComment(buffer, start) {
  let index = start + 1;
  while (index < buffer.length && buffer[index] !== 10 && buffer[index] !== 13) index += 1;
  return index;
}

function readToken(buffer, start) {
  let index = start;
  while (index < buffer.length && !isWhiteSpace(buffer[index]) && !Buffer.from('[]()<>/%').includes(buffer[index])) index += 1;
  return { value: buffer.subarray(start, index).toString('latin1'), next: index };
}

function parseArray(buffer, start) {
  const values = [];
  let index = start + 1;
  while (index < buffer.length) {
    while (index < buffer.length && isWhiteSpace(buffer[index])) index += 1;
    if (buffer[index] === 37) {
      index = skipComment(buffer, index);
      continue;
    }
    if (buffer[index] === 93) return { value: values, next: index + 1 };
    if (buffer[index] === 40) {
      const parsed = parseLiteralString(buffer, index);
      values.push(parsed.value);
      index = parsed.next;
      continue;
    }
    if (buffer[index] === 60 && buffer[index + 1] !== 60) {
      const parsed = parseHexString(buffer, index);
      values.push(parsed.value);
      index = parsed.next;
      continue;
    }
    if (buffer[index] === 91) {
      const parsed = parseArray(buffer, index);
      values.push(...parsed.value);
      index = parsed.next;
      continue;
    }
    const parsed = readToken(buffer, index);
    if (parsed.next === index) {
      index += 1;
      continue;
    }
    index = parsed.next;
  }
  throw new Error('PDF array is truncated.');
}

function tokenizeContent(buffer) {
  const tokens = [];
  let index = 0;
  while (index < buffer.length) {
    while (index < buffer.length && isWhiteSpace(buffer[index])) index += 1;
    if (index >= buffer.length) break;
    if (buffer[index] === 37) {
      index = skipComment(buffer, index);
      continue;
    }
    if (buffer[index] === 40) {
      const parsed = parseLiteralString(buffer, index);
      tokens.push({ type: 'text', value: parsed.value });
      index = parsed.next;
      continue;
    }
    if (buffer[index] === 60 && buffer[index + 1] !== 60) {
      const parsed = parseHexString(buffer, index);
      tokens.push({ type: 'text', value: parsed.value });
      index = parsed.next;
      continue;
    }
    if (buffer[index] === 91) {
      const parsed = parseArray(buffer, index);
      tokens.push({ type: 'array', value: parsed.value });
      index = parsed.next;
      continue;
    }
    if (buffer[index] === 60 && buffer[index + 1] === 60) {
      index += 2;
      continue;
    }
    if (buffer[index] === 62 && buffer[index + 1] === 62) {
      index += 2;
      continue;
    }
    const parsed = readToken(buffer, index);
    if (parsed.next === index) {
      index += 1;
      continue;
    }
    tokens.push({ type: 'operator', value: parsed.value });
    index = parsed.next;
  }
  return tokens;
}

function decodeTextBytes(value) {
  if (value.length >= 2 && value[0] === 0xfe && value[1] === 0xff) {
    let text = '';
    for (let index = 2; index + 1 < value.length; index += 2) text += String.fromCharCode((value[index] << 8) | value[index + 1]);
    return text;
  }
  if (value.length >= 2 && value[0] === 0xff && value[1] === 0xfe) return value.subarray(2).toString('utf16le');
  return value.toString('latin1');
}

function extractContentText(buffer) {
  const tokens = tokenizeContent(buffer);
  let text = '';
  let lastWasText = false;
  function append(value) {
    const decoded = decodeTextBytes(value);
    if (!decoded) return;
    if (lastWasText && text && !/[\s\n]$/.test(text) && !/^\s/.test(decoded)) text += ' ';
    text += decoded;
    lastWasText = true;
  }
  function newline() {
    if (text && !text.endsWith('\n')) text += '\n';
    lastWasText = false;
  }
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index];
    if (token.type !== 'operator') continue;
    if (token.value === 'Tj' && tokens[index - 1]?.type === 'text') append(tokens[index - 1].value);
    else if (token.value === 'TJ' && tokens[index - 1]?.type === 'array') {
      for (const value of tokens[index - 1].value) if (Buffer.isBuffer(value)) append(value);
    } else if (token.value === 'T*' || token.value === 'Td' || token.value === 'TD') newline();
  }
  return text;
}

function decodeStream(raw, dictionary) {
  const filters = [...dictionary.matchAll(/\/Filter\s*(?:\[\s*)?\/(\w+)/g)].map((match) => match[1]);
  if (!filters.length) return raw;
  if (filters.length === 1 && filters[0] === 'FlateDecode') {
    try { return zlib.inflateSync(raw); } catch { throw new Error('PDF FlateDecode stream is invalid.'); }
  }
  return null;
}

function extractStreams(buffer) {
  const source = buffer.toString('latin1');
  const streams = [];
  let cursor = 0;
  while (true) {
    const streamStart = source.indexOf('stream', cursor);
    if (streamStart < 0) break;
    const dictionaryStart = source.lastIndexOf('<<', streamStart);
    const dictionaryEnd = source.indexOf('>>', dictionaryStart + 2);
    if (dictionaryStart < 0 || dictionaryEnd < dictionaryStart || dictionaryEnd > streamStart) {
      cursor = streamStart + 6;
      continue;
    }
    let dataStart = skipLineBreak(buffer, streamStart + 6);
    const streamEnd = source.indexOf('endstream', dataStart);
    if (streamEnd < 0) throw new Error('PDF stream is truncated.');
    let dataEnd = streamEnd;
    if (dataEnd > dataStart && buffer[dataEnd - 1] === 10) dataEnd -= 1;
    if (dataEnd > dataStart && buffer[dataEnd - 1] === 13) dataEnd -= 1;
    const dictionary = source.slice(dictionaryStart, dictionaryEnd + 2);
    const decoded = decodeStream(buffer.subarray(dataStart, dataEnd), dictionary);
    if (decoded) streams.push(decoded);
    cursor = streamEnd + 9;
  }
  if (!streams.length) throw new Error('PDF contains no readable text streams.');
  return streams;
}

function normalizeExtractedText(value) {
  return String(value || '')
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trim())
    .filter((line, index, lines) => line || lines[index - 1])
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractPdfText(input, { maxBytes = DEFAULT_MAX_PDF_BYTES, maxTextChars = DEFAULT_MAX_TEXT_CHARS } = {}) {
  const buffer = asBuffer(input);
  if (!Number.isInteger(maxBytes) || maxBytes < 1) throw new RangeError('Invalid PDF byte limit.');
  if (buffer.length > maxBytes) throw new RangeError('PDF document is too large.');
  if (buffer.length < 5 || buffer.subarray(0, 5).toString('latin1') !== '%PDF-') throw new TypeError('Input is not a PDF document.');
  const header = buffer.toString('latin1', 0, Math.min(buffer.length, 1024 * 1024));
  if (/\/Encrypt\b/.test(header) || /\/Encrypt\b/.test(buffer.toString('latin1'))) throw new Error('Encrypted PDF documents are not supported.');
  if (!Number.isInteger(maxTextChars) || maxTextChars < 1) throw new RangeError('Invalid PDF text limit.');
  const extracted = normalizeExtractedText(extractStreams(buffer).map(extractContentText).join('\n'));
  if (!extracted) throw new Error('PDF does not contain extractable text.');
  if (extracted.length > maxTextChars) throw new RangeError('Extracted PDF text is too large.');
  return extracted;
}

module.exports = { DEFAULT_MAX_PDF_BYTES, DEFAULT_MAX_TEXT_CHARS, extractPdfText };

