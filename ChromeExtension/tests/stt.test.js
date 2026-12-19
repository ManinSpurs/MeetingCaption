import test from 'node:test';
import assert from 'node:assert/strict';
import { isPhantom, transcribe, transcriptionForm } from '../lib/openai-stt.js';
import { fakeFetch } from './helpers.js';

const KEY = 'sk-' + 'x'.repeat(40);

test('the form carries the model, language and glossary prompt', async () => {
  const form = transcriptionForm(new Uint8Array([1, 2, 3]), { language: 'ja', model: 'gpt-4o-transcribe', prompt: 'heap, ヒープ' });
  assert.equal(form.get('model'), 'gpt-4o-transcribe');
  assert.equal(form.get('language'), 'ja');
  assert.equal(form.get('prompt'), 'heap, ヒープ');
  assert.equal(form.get('response_format'), 'json');
  assert.equal(form.get('file').name, 'utterance.wav');
  assert.equal(transcriptionForm(new Uint8Array(1)).get('language'), null);
});

test('transcribe returns the text and drops invented outros', async () => {
  const f = fakeFetch(200, { text: ' 오늘 회의 시작하겠습니다 ' });
  assert.equal(await transcribe(new Uint8Array(4), { apiKey: KEY, fetchImpl: f }), '오늘 회의 시작하겠습니다');
  assert.equal(f.calls[0].url, 'https://api.openai.com/v1/audio/transcriptions');
  assert.equal(f.calls[0].init.headers.Authorization, `Bearer ${KEY}`);
  assert.equal(await transcribe(new Uint8Array(4), { apiKey: KEY, fetchImpl: fakeFetch(200, { text: '시청해 주셔서 감사합니다.' }) }), '');
  assert.ok(isPhantom('Thank you for watching!'));
  assert.ok(!isPhantom('Thank you, everyone.'));
});

test('transcribe errors', async () => {
  await assert.rejects(transcribe(new Uint8Array(4), { apiKey: KEY, fetchImpl: fakeFetch(401, {}) }), (e) => e.kind === 'rejectedKey');
  await assert.rejects(transcribe(new Uint8Array(4), { apiKey: '', fetchImpl: fakeFetch(200, {}) }), (e) => e.kind === 'missingKey');
});
