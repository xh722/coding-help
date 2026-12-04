(() => {
  'use strict';

  function createTranscriptTimeline({ maxEntries = 200 } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1) throw new TypeError('maxEntries must be a positive integer');
    let finalEntries = [];
    let partial = null;

    function apply(event) {
      if (!event || !['transcript.partial', 'transcript.final'].includes(event.type)) return snapshot();
      const text = String(event.text || '').trim();
      if (!text) return snapshot();
      const entry = { kind: event.type === 'transcript.partial' ? 'partial' : 'final', text, timestamp: event.timestamp };
      if (entry.kind === 'partial') partial = entry;
      else {
        partial = null;
        finalEntries = [entry, ...finalEntries].slice(0, maxEntries);
      }
      return snapshot();
    }

    function reset() {
      partial = null;
      finalEntries = [];
    }

    function snapshot() {
      return partial ? [partial, ...finalEntries] : [...finalEntries];
    }

    return { apply, reset, snapshot };
  }

  if (typeof window !== 'undefined') window.createTranscriptTimeline = createTranscriptTimeline;
  if (typeof module === 'object' && module.exports) module.exports = { createTranscriptTimeline };
})();
