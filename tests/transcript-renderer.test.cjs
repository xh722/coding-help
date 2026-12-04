'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

function loadTimeline() {
  try {
    return require('../apps/desktop/renderer/transcript-renderer.js').createTranscriptTimeline;
  } catch (error) {
    assert.fail(`transcript timeline module is missing: ${error.message}`);
  }
}

test('streaming partial text updates one live entry and final replaces it', () => {
  const createTranscriptTimeline = loadTimeline();
  const timeline = createTranscriptTimeline();

  timeline.apply({ type: 'transcript.partial', text: 'hello', timestamp: 1 });
  timeline.apply({ type: 'transcript.partial', text: 'hello world', timestamp: 2 });
  assert.deepEqual(timeline.snapshot(), [{ kind: 'partial', text: 'hello world', timestamp: 2 }]);

  timeline.apply({ type: 'transcript.final', text: 'hello world', timestamp: 3 });
  assert.deepEqual(timeline.snapshot(), [{ kind: 'final', text: 'hello world', timestamp: 3 }]);
});

test('streaming transcript keeps final entries newest first and bounds history', () => {
  const createTranscriptTimeline = loadTimeline();
  const timeline = createTranscriptTimeline({ maxEntries: 2 });

  timeline.apply({ type: 'transcript.final', text: 'one', timestamp: 1 });
  timeline.apply({ type: 'transcript.final', text: 'two', timestamp: 2 });
  timeline.apply({ type: 'transcript.final', text: 'three', timestamp: 3 });

  assert.deepEqual(timeline.snapshot(), [
    { kind: 'final', text: 'three', timestamp: 3 },
    { kind: 'final', text: 'two', timestamp: 2 },
  ]);
});
