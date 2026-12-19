import test from 'node:test';
import assert from 'node:assert/strict';
import { correct, hints, merge, newEntry, parseCSV, protect, restore, toCSV } from '../lib/glossary.js';

const heap = newEntry({ term: 'heap', ko: '힙', ja: 'ヒープ', variants: ['hip', 'heep'] });

test('corrects misrecognitions as whole words only', () => {
  assert.equal(correct('The hip is full', [heap]), 'The heap is full');
  assert.equal(correct('Hip hop and hipster', [heap]), 'heap hop and hipster');
});

test('English term to fixed Korean rendering, with the particle re-picked', () => {
  const p = protect('The heap is full', [heap], 'ko');
  assert.equal(p.text, 'The QXZ0Q is full');
  // The translator chose 이 (after a consonant) for the placeholder; 힙 ends in a consonant too.
  assert.equal(restore('QXZ0Q이 가득 찼습니다', p), '힙이 가득 찼습니다');
  const banana = newEntry({ term: 'banana', ko: '바나나' });
  const q = protect('banana is yellow', [banana], 'ko');
  assert.equal(restore('QXZ0Q은 노랗다', q), '바나나는 노랗다');
});

test('Korean rendering back to the English term, with particles and stacked particles', () => {
  const p = protect('힙에서는 메모리를 할당한다', [heap], 'en');
  assert.equal(p.text, 'QXZ0Q에서는 메모리를 할당한다');
  assert.equal(restore('Memory is allocated on the QXZ0Q', p), 'Memory is allocated on the heap');
});

test('a one-syllable rendering does not match inside a longer word', () => {
  const soup = newEntry({ term: 'soup', ko: '국' });
  assert.equal(protect('국가 정책', [soup], 'en'), null);
  assert.ok(protect('국에서 맛이 난다', [soup], 'en'));
  assert.ok(protect('국 맛있다', [soup], 'en'));
});

test('a rendering shared by two terms is left to the translator', () => {
  const apple = newEntry({ term: 'apple', ko: '사과' });
  const apology = newEntry({ term: 'apology', ko: '사과' });
  assert.equal(protect('사과를 했다', [apple, apology], 'en'), null);
});

test('Japanese forms match inside a sentence and translate across all three languages', () => {
  const p = protect('ヒープが足りません', [heap], 'ko');
  assert.equal(p.text, 'QXZ0Qが足りません');
  assert.equal(restore('QXZ0Q가 부족합니다', p), '힙이 부족합니다');
  // A one-syllable rendering takes only a longer particle ("힙이" could be another word).
  assert.equal(protect('힙이 부족합니다', [heap], 'ja'), null);
  const q = protect('힙 영역이 부족합니다', [heap], 'ja');
  assert.equal(q.text, 'QXZ0Q 영역이 부족합니다');
  assert.equal(restore('QXZ0Q領域が足りません', q), 'ヒープ領域が足りません');
});

test('restore refuses a dropped or repeated placeholder', () => {
  const p = protect('The heap is full', [heap], 'ko');
  assert.equal(restore('가득 찼습니다', p), null);
  assert.equal(restore('QXZ0Q QXZ0Q 가득', p), null);
});

test('reads the Mac app export and its own CSV', () => {
  const app = parseCSV('term,korean,variants\nheap,힙,hip|heep\n"C, D",씨디,\n');
  assert.deepEqual(app.map((e) => [e.term, e.ko, e.variants]), [['heap', '힙', ['hip', 'heep']], ['C, D', '씨디', []]]);
  const csv = toCSV([heap]);
  assert.equal(csv, 'term,ko,en,ja,variants\nheap,힙,,ヒープ,hip|heep\n');
  const back = parseCSV(csv)[0];
  assert.deepEqual([back.term, back.ko, back.ja, back.variants], ['heap', '힙', 'ヒープ', ['hip', 'heep']]);
  assert.deepEqual(parseCSV('alpha\nbeta').map((e) => e.term), ['alpha', 'beta']);
});

test('merge replaces same terms and keeps ids', () => {
  const merged = merge([heap], [newEntry({ term: 'HEAP', ko: '힙 영역' }), newEntry({ term: 'stack', ko: '스택' })]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].id, heap.id);
  assert.equal(merged[0].ko, '힙 영역');
});

test('hints list every term and rendering', () => {
  assert.deepEqual(hints([heap]), ['heap', '힙', 'ヒープ']);
});
