import test from 'node:test';
import assert from 'node:assert/strict';
import { downsample, encodeWav, UtteranceSegmenter } from '../lib/audio.js';

const tone = (ms, rate = 16000, amp = 0.3) => Float32Array.from({ length: (rate * ms) / 1000 }, (_, i) => amp * Math.sin((2 * Math.PI * 220 * i) / rate));
const quiet = (ms, rate = 16000) => Float32Array.from({ length: (rate * ms) / 1000 }, () => (Math.random() - 0.5) * 0.002);

test('WAV header and samples', () => {
  const wav = encodeWav(Float32Array.from([0, 1, -1]), 16000);
  const view = new DataView(wav.buffer);
  assert.equal(String.fromCharCode(...wav.slice(0, 4)), 'RIFF');
  assert.equal(String.fromCharCode(...wav.slice(8, 12)), 'WAVE');
  assert.equal(view.getUint32(24, true), 16000);
  assert.equal(view.getUint32(40, true), 6);
  assert.equal(view.getInt16(46, true), 32767);
  assert.equal(view.getInt16(48, true), -32768);
});

test('downsample 48 kHz to 16 kHz', () => {
  assert.equal(downsample(new Float32Array(4800), 48000).length, 1600);
  assert.equal(downsample(new Float32Array(441), 44100).length, 160);
});

test('the segmenter cuts at pauses and skips clicks', () => {
  const out = [];
  const seg = new UtteranceSegmenter({ pauseMs: 600, onUtterance: (s) => out.push(s.length / 16) });
  seg.push(quiet(500));
  seg.push(tone(1200));
  seg.push(quiet(900));
  seg.push(tone(60)); // a click, too short to send
  seg.push(quiet(900));
  seg.push(tone(800));
  seg.push(quiet(200));
  seg.flush();
  assert.equal(out.length, 2);
  assert.ok(out[0] >= 1200 && out[0] <= 1200 + 300 + 200, `first utterance ${out[0]} ms`);
  assert.ok(out[1] >= 800, `second utterance ${out[1]} ms`);
});

test('the segmenter splits long speech at the limit', () => {
  const out = [];
  const seg = new UtteranceSegmenter({ maxMs: 2000, onUtterance: (s) => out.push(s.length) });
  seg.push(tone(5000));
  seg.flush();
  assert.equal(out.length, 3);
});
