import test from 'node:test';
import assert from 'node:assert/strict';
import { CaptionPipeline } from '../lib/pipeline.js';
import { newEntry } from '../lib/glossary.js';

function fakeTranslate(answer) {
  const calls = [];
  const impl = async (request) => { calls.push(request); return { text: answer(request), detected: request.source }; };
  impl.calls = calls;
  return impl;
}

test('translates a final caption into the target and updates twice', async () => {
  const updates = [];
  const translateImpl = fakeTranslate(() => '회의를 시작합시다');
  const p = new CaptionPipeline({ settings: { target: 'ko', alternate: 'en', provider: 'google' }, translateImpl, onUpdate: (c) => updates.push(c.status) });
  const c = p.add("Let's start the meeting", 'en');
  await c.done;
  assert.equal(c.translation, '회의를 시작합시다');
  assert.deepEqual(updates, ['translating', 'done']);
  assert.deepEqual([translateImpl.calls[0].source, translateImpl.calls[0].target], ['en', 'ko']);
});

test('detects the language when the recognizer did not say, and uses the alternate target', async () => {
  const translateImpl = fakeTranslate(() => 'Hello');
  const p = new CaptionPipeline({ settings: { target: 'ko', alternate: 'en', provider: 'deepl' }, translateImpl });
  const c = p.add('안녕하세요');
  await c.done;
  assert.equal(c.source, 'ko');
  assert.equal(c.target, 'en');
  const j = p.add('こんにちは');
  await j.done;
  assert.equal(j.target, 'ko');
});

test('glossary: fixes misrecognitions, protects terms, retries plainly when a placeholder is lost', async () => {
  const glossary = [newEntry({ term: 'heap', ko: '힙', variants: ['hip'] })];
  const kept = fakeTranslate((r) => r.text.replace('The QXZ0Q is full', 'QXZ0Q이 가득 찼다'));
  const p = new CaptionPipeline({ settings: { target: 'ko', alternate: 'none', provider: 'google' }, glossary, translateImpl: kept });
  const c = p.add('The hip is full', 'en');
  await c.done;
  assert.equal(c.original, 'The heap is full');
  assert.equal(c.translation, '힙이 가득 찼다');

  const dropped = fakeTranslate((r) => (r.text.includes('QXZ') ? '가득 찼다' : '힙 영역이 가득 찼다'));
  const q = new CaptionPipeline({ settings: { target: 'ko', alternate: 'none', provider: 'google' }, glossary, translateImpl: dropped });
  const d = q.add('The heap is full', 'en');
  await d.done;
  assert.equal(d.translation, '힙 영역이 가득 찼다');
  assert.equal(dropped.calls.length, 2);
});

test('no translation when off, for the same language, or for text without letters', () => {
  const translateImpl = fakeTranslate(() => 'x');
  const off = new CaptionPipeline({ settings: { target: 'ko', alternate: 'en', provider: 'none' }, translateImpl });
  assert.equal(off.add('Hello', 'en').status, 'none');
  const same = new CaptionPipeline({ settings: { target: 'ko', alternate: 'none', provider: 'google' }, translateImpl });
  assert.equal(same.add('안녕', 'ko').status, 'none');
  assert.equal(same.add('2024', null).status, 'none');
  assert.equal(same.add('   '), null);
  assert.equal(translateImpl.calls.length, 0);
});

test('a failed translation keeps the caption and shows the error', async () => {
  const p = new CaptionPipeline({ settings: { target: 'ko', alternate: 'en', provider: 'google' }, translateImpl: async () => { throw new Error('Google 키가 없습니다.'); } });
  const c = p.add('Hello', 'en');
  await c.done;
  assert.equal(c.status, 'error');
  assert.equal(c.error, 'Google 키가 없습니다.');
  assert.equal(JSON.parse(JSON.stringify(c)).original, 'Hello');
});

test('text and SRT export', async () => {
  let t = Date.UTC(2026, 11, 19, 1, 0, 0);
  const p = new CaptionPipeline({ settings: { target: 'ko', alternate: 'en', provider: 'google' }, translateImpl: fakeTranslate(() => '안녕'), now: () => t });
  t += 1500;
  await p.add('Hello', 'en').done;
  t += 2000;
  p.add('2024', null);
  assert.match(p.toText(), /\] Hello\n {4}→ 안녕\n\[.*\] 2024\n$/);
  assert.equal(p.toSRT(), '1\n00:00:01,500 --> 00:00:03,500\nHello\n안녕\n\n2\n00:00:03,500 --> 00:00:07,500\n2024\n');
});
