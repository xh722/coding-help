'use strict';

const MAX_VALUE_LENGTH = 2000;

function redact(value) {
  return String(value ?? '')
    .replace(/(api[-_ ]?key|authorization|bearer|secret|token)(\s*[:=]\s*)([^\s,;]+)/gi, '$1$2[redacted]')
    .slice(0, MAX_VALUE_LENGTH);
}

function addValue(lines, label, value) {
  if (value !== undefined && value !== null && String(value).length > 0) lines.push(`${label}: ${redact(value)}`);
}

function addValues(lines, label, values) {
  for (const value of Array.isArray(values) ? values : []) addValue(lines, label, value);
}

function formatDiagnostics(state = {}) {
  const lines = [];
  addValue(lines, 'phase', state.phase || 'unknown');
  addValue(lines, 'app-root', state.appRoot);
  addValue(lines, 'electron', state.executablePath);
  addValue(lines, 'resolved-electron', state.resolvedExecutable);
  addValue(lines, 'args', state.args?.join(' '));
  addValue(lines, 'url', state.url);
  addValue(lines, 'auth', state.authBadge);
  addValue(lines, 'ocr', state.ocrStatus);
  addValue(lines, 'ocr-button-disabled', state.ocrButtonDisabled);
  addValues(lines, 'pageerror', state.pageErrors);
  addValues(lines, 'console', state.consoleMessages);
  addValues(lines, 'requestfailed', state.requestFailures);
  addValue(lines, 'stdout', state.processOutput?.stdout);
  addValue(lines, 'stderr', state.processOutput?.stderr);
  addValue(lines, 'error', state.error);
  return lines.join('\n');
}

module.exports = { formatDiagnostics };
