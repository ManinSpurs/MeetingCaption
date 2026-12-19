import test from 'node:test';
import assert from 'node:assert/strict';
import { deeplRequest, googleRequest, openaiRequest, papagoRequest, ServiceError, translate } from '../lib/translators.js';
import { fakeFetch } from './helpers.js';

const KEY = 'AIzaFakeKeyForTesting1234567890';

test('Google request for each direction', () => {
  const r = googleRequest('会議', 'ja', 'ko', KEY);
  assert.equal(r.url, 'https://translation.googleapis.com/language/translate/v2');
  assert.equal(r.headers['X-goog-api-key'], KEY);
  assert.deepEqual(JSON.parse(r.body), { q: '会議', target: 'ko', format: 'text', source: 'ja' });
  assert.equal(JSON.parse(googleRequest('x', null, 'en', KEY).body).source, undefined);
});

test('DeepL picks the free host for :fx keys and a regional English target', () => {
  const free = deeplRequest('안녕', 'ko', 'en', 'abcdefghijklmnopqrstuvwxyz:fx');
  assert.equal(free.url, 'https://api-free.deepl.com/v2/translate');
  assert.deepEqual(JSON.parse(free.body), { text: ['안녕'], target_lang: 'EN-US', source_lang: 'KO' });
  assert.equal(deeplRequest('hi', 'en', 'ja', 'abcdefghijklmnopqrstuvwxyz').url, 'https://api.deepl.com/v2/translate');
  assert.equal(JSON.parse(deeplRequest('hi', 'en', 'ja', 'k'.repeat(30)).body).source_lang, 'EN');
});

test('Papago uses auto when the source is unknown', () => {
  const r = papagoRequest('hello', null, 'ja', 'id12', 'secret');
  assert.deepEqual(JSON.parse(r.body), { source: 'auto', target: 'ja', text: 'hello' });
  assert.equal(r.headers['X-NCP-APIGW-API-KEY-ID'], 'id12');
});

test('OpenAI translation asks to keep placeholders', () => {
  const body = JSON.parse(openaiRequest('QXZ0Q is full', 'en', 'ja', 'sk-' + 'x'.repeat(30)).body);
  assert.equal(body.model, 'gpt-5-mini');
  assert.match(body.messages[0].content, /English into Japanese/);
  assert.match(body.messages[0].content, /QXZ0Q/);
});

test('translate parses each provider and never follows redirects', async () => {
  const google = fakeFetch(200, { data: { translations: [{ translatedText: '회의', detectedSourceLanguage: 'ja' }] } });
  assert.deepEqual(await translate({ provider: 'google', text: '会議', source: null, target: 'ko', keys: { googleKey: KEY }, fetchImpl: google }),
    { text: '회의', detected: 'ja' });
  assert.equal(google.calls[0].init.redirect, 'error');
  assert.equal(google.calls[0].init.credentials, 'omit');

  const deepl = fakeFetch(200, { translations: [{ text: 'Hello', detected_source_language: 'KO' }] });
  assert.deepEqual(await translate({ provider: 'deepl', text: '안녕', source: null, target: 'en', keys: { deeplKey: 'k'.repeat(30) }, fetchImpl: deepl }),
    { text: 'Hello', detected: 'ko' });

  const papago = fakeFetch(200, { message: { result: { translatedText: 'こんにちは', srcLangType: 'ko' } } });
  assert.equal((await translate({ provider: 'papago', text: '안녕', source: 'ko', target: 'ja', keys: { papagoId: 'abcd', papagoSecret: 's'.repeat(30) }, fetchImpl: papago })).text, 'こんにちは');

  const openai = fakeFetch(200, { choices: [{ message: { content: ' 안녕하세요 \n' } }] });
  assert.equal((await translate({ provider: 'openai', text: 'Hello', source: 'en', target: 'ko', keys: { openaiKey: 'sk-' + 'x'.repeat(30) }, fetchImpl: openai })).text, '안녕하세요');
});

test('errors are fixed Korean messages without the server text or the key', async () => {
  const leaky = fakeFetch(403, { error: { message: `bad key ${KEY}` } });
  await assert.rejects(translate({ provider: 'google', text: 'x', source: 'en', target: 'ko', keys: { googleKey: KEY }, fetchImpl: leaky }),
    (e) => e instanceof ServiceError && e.kind === 'forbidden' && !e.message.includes(KEY) && !e.message.includes('bad key'));
  await assert.rejects(translate({ provider: 'deepl', text: 'x', source: 'en', target: 'ko', keys: { deeplKey: 'k'.repeat(30) }, fetchImpl: fakeFetch(456, {}) }),
    (e) => e.kind === 'quota');
  await assert.rejects(translate({ provider: 'deepl', text: 'x', source: 'en', target: 'ko', keys: {}, fetchImpl: fakeFetch(200, {}) }),
    (e) => e.kind === 'missingKey');
  await assert.rejects(translate({ provider: 'google', text: 'x', source: 'en', target: 'ko', keys: { googleKey: 'has space in it 12345678901' }, fetchImpl: fakeFetch(200, {}) }),
    (e) => e.kind === 'invalidKey');
  await assert.rejects(translate({ provider: 'openai', text: 'x', source: 'en', target: 'ko', keys: { openaiKey: 'sk-' + 'x'.repeat(30) }, fetchImpl: fakeFetch(429, { error: { code: 'insufficient_quota' } }) }),
    (e) => e.kind === 'quota');
  const offline = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(translate({ provider: 'google', text: 'x', source: 'en', target: 'ko', keys: { googleKey: KEY }, fetchImpl: offline }),
    (e) => e.kind === 'network');
  await assert.rejects(translate({ provider: 'google', text: 'x', source: 'en', target: 'ko', keys: { googleKey: KEY }, fetchImpl: fakeFetch(200, { data: { translations: [] } }) }),
    (e) => e.kind === 'invalidResponse');
});
