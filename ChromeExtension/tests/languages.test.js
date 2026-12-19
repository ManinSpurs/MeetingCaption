import test from 'node:test';
import assert from 'node:assert/strict';
import { chooseTarget, detectLanguage, normalizeLanguage } from '../lib/languages.js';

test('detects the three languages by script', () => {
  assert.equal(detectLanguage('오늘 회의를 시작하겠습니다'), 'ko');
  assert.equal(detectLanguage('Let us start the meeting.'), 'en');
  assert.equal(detectLanguage('会議を始めましょう'), 'ja');
  assert.equal(detectLanguage('東京大学'), 'ja');
  assert.equal(detectLanguage('API 키를 저장해 주세요'), 'ko');
  assert.equal(detectLanguage('React의 useEffect'), 'ko');
  assert.equal(detectLanguage('123, 456.'), null);
});

test('normalizes locale codes', () => {
  assert.equal(normalizeLanguage('ko-KR'), 'ko');
  assert.equal(normalizeLanguage('EN'), 'en');
  assert.equal(normalizeLanguage('ja_JP'), 'ja');
  assert.equal(normalizeLanguage('zh-CN'), null);
});

test('translates into the target, or the alternate when already in the target', () => {
  const s = { target: 'ko', alternate: 'en' };
  assert.equal(chooseTarget('en', s), 'ko');
  assert.equal(chooseTarget('ja', s), 'ko');
  assert.equal(chooseTarget('ko', s), 'en');
  assert.equal(chooseTarget('ko', { target: 'ko', alternate: 'none' }), null);
  assert.equal(chooseTarget('ko', { target: 'ko', alternate: 'ko' }), null);
  assert.equal(chooseTarget('en', { target: 'none', alternate: 'en' }), null);
});
