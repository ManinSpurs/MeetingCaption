import test from 'node:test';
import assert from 'node:assert/strict';
import { ChromeSpeechRecognizer, chromeMajorVersion, OpenAIRecognizer } from '../lib/recognizers.js';

test('reads the Chrome version', () => {
  assert.equal(chromeMajorVersion({ userAgentData: { brands: [{ brand: 'Google Chrome', version: '143' }] } }), 143);
  assert.equal(chromeMajorVersion({ userAgent: 'Mozilla/5.0 ... Chrome/134.0.0.0 Safari/537.36' }), 134);
});

class FakeRecognition {
  static instances = [];
  constructor() { FakeRecognition.instances.push(this); this.started = null; }
  start(track) { this.started = track; }
  stop() { this.onend?.(); }
}

const result = (text, isFinal) => Object.assign([{ transcript: text }], { isFinal });

test('Chrome recognizer: feeds the track, reports interim and final text, restarts after Chrome ends a session', async () => {
  globalThis.SpeechRecognition = FakeRecognition;
  FakeRecognition.instances = [];
  const track = { readyState: 'live' };
  const finals = [];
  const interims = [];
  const r = new ChromeSpeechRecognizer({ track, language: 'ja', onFinal: (t, l) => finals.push([t, l]), onInterim: (t) => interims.push(t) });
  await r.start();
  const first = FakeRecognition.instances[0];
  assert.equal(first.started, track);
  assert.equal(first.lang, 'ja-JP');
  assert.equal(first.continuous, true);
  first.onresult({ resultIndex: 0, results: [result('会議を', false)] });
  first.onresult({ resultIndex: 0, results: [result('会議を始めます', true)] });
  assert.deepEqual(finals, [['会議を始めます', 'ja']]);
  assert.ok(interims.includes('会議を'));
  first.onend();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(FakeRecognition.instances.length, 2);
  r.stop();
  await new Promise((resolve) => setTimeout(resolve, 200));
  assert.equal(FakeRecognition.instances.length, 2);
  delete globalThis.SpeechRecognition;
});

test('Chrome recognizer: a blocked service stops with a Korean message', async () => {
  globalThis.SpeechRecognition = FakeRecognition;
  FakeRecognition.instances = [];
  const errors = [];
  const r = new ChromeSpeechRecognizer({ track: { readyState: 'live' }, language: 'ko', onError: (e) => errors.push(e.message) });
  await r.start();
  FakeRecognition.instances[0].onerror({ error: 'service-not-allowed' });
  assert.equal(r.running, false);
  assert.match(errors[0], /크롬 음성인식 서비스/);
  delete globalThis.SpeechRecognition;
});

test('OpenAI recognizer emits utterances in spoken order even when answers come back out of order', async () => {
  const finals = [];
  const delays = [60, 10, 30];
  let n = 0;
  const transcribeImpl = (wav, options) => {
    const i = n++;
    return new Promise((resolve) => setTimeout(() => resolve(`문장 ${i} ${options.language ?? 'auto'}`), delays[i]));
  };
  const r = new OpenAIRecognizer({ apiKey: 'k', language: null, transcribeImpl, onFinal: (t) => finals.push(t) });
  r.send(new Float32Array(1600));
  r.send(new Float32Array(1600));
  r.send(new Float32Array(1600));
  await new Promise((resolve) => setTimeout(resolve, 120));
  assert.deepEqual(finals, ['문장 0 auto', '문장 1 auto', '문장 2 auto']);
});

test('OpenAI recognizer: a rejected key is fatal, a network error is not', async () => {
  const seen = [];
  const fail = (kind) => () => Promise.reject(Object.assign(new Error(kind), { kind }));
  const a = new OpenAIRecognizer({ apiKey: 'k', transcribeImpl: fail('rejectedKey'), onError: (e, info) => seen.push(info.fatal) });
  a.send(new Float32Array(10));
  const b = new OpenAIRecognizer({ apiKey: 'k', transcribeImpl: fail('network'), onError: (e, info) => seen.push(info.fatal) });
  b.send(new Float32Array(10));
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.deepEqual(seen, [true, false]);
});
