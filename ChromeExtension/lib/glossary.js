// The glossary from the Mac app, extended from Korean to Korean, English and Japanese.
//
// An entry is one term with its fixed renderings:
//   { id, term, ko, en, ja, variants }
// - term: the word as it should read in the original captions (any of the three languages).
// - ko / en / ja: fixed renderings for translations into that language; empty means
//   "translate normally".
// - variants: misrecognitions that are corrected to `term` in final captions.
//
// Before a caption is translated, each term or rendering it contains is swapped for a
// placeholder ("QXZ0Q"), and the translation gets the fixed rendering back. If the
// translator drops or repeats a placeholder, the caller translates the sentence normally.

import { detectLanguage, LANGUAGE_CODES } from './languages.js';

const MARKER = 'QXZ';
const token = (index) => `${MARKER}${index}Q`;

const clean = (value) => (typeof value === 'string' ? value.trim() : '');

export function newEntry(fields = {}) {
  return {
    id: fields.id || (globalThis.crypto?.randomUUID?.() ?? `g${Date.now()}${Math.random().toString(16).slice(2)}`),
    term: clean(fields.term),
    ko: clean(fields.ko),
    en: clean(fields.en),
    ja: clean(fields.ja),
    variants: (Array.isArray(fields.variants) ? fields.variants : splitVariants(fields.variants || ''))
      .map(clean).filter(Boolean),
  };
}

export function splitVariants(text) {
  return String(text).split(/[,|;]/).map((v) => v.trim()).filter(Boolean);
}

function usable(entries) {
  return (Array.isArray(entries) ? entries : []).map((e) => newEntry(e)).filter((e) => e.term);
}

// MARK: - Word boundaries (ported from Glossary.swift)

const WORD = /[\p{L}\p{N}_]/u;
const JOINERS = new Set(['-', '‐', '–', '.', '/', '&', '\\']);
const SUFFIX_SYMBOLS = new Set(['+', '#']);
const PREFIX_SYMBOLS = new Set(['.', '#', '@', '$']);
const isWord = (ch) => ch !== undefined && WORD.test(ch);

function boundaryBefore(text, index) {
  if (index <= 0) return true;
  const prev = text[index - 1];
  if (isWord(prev) || PREFIX_SYMBOLS.has(prev)) return false;
  if (!JOINERS.has(prev) || index - 1 <= 0) return true;
  return !isWord(text[index - 2]);
}

function boundaryAfter(text, index) {
  if (index >= text.length) return true;
  const ch = text[index];
  if (isWord(ch) || SUFFIX_SYMBOLS.has(ch)) return false;
  if (!JOINERS.has(ch) || index + 1 >= text.length) return true;
  return !isWord(text[index + 1]);
}

// Particles and endings that may follow a Korean word without making it another word.
const KOREAN_ENDINGS = [
  '에서', '에게', '으로', '까지', '부터', '처럼', '보다', '이랑', '하고', '이나', '이고', '이다', '입니다', '이에요', '예요',
  '은', '는', '이', '가', '을', '를', '의', '에', '와', '과', '로', '도', '만', '나', '랑', '고',
];
const STACKED_KOREAN_ENDINGS = ['은', '는', '도', '만', '의', '이', '가', '을', '를'];

/** After a one-syllable word a one-syllable particle is too often part of a longer word
 *  ("국" + "가" is "국가"), so such a word takes only a longer particle ("국에서"). */
function endsKoreanWord(text, index, singleSyllable) {
  if (boundaryAfter(text, index)) return true;
  const rest = text.slice(index);
  return KOREAN_ENDINGS.some((ending) => {
    if (!rest.startsWith(ending) || (singleSyllable && ending.length === 1)) return false;
    const after = index + ending.length;
    if (boundaryAfter(text, after)) return true;
    const more = text.slice(after);
    return STACKED_KOREAN_ENDINGS.some((second) => more.startsWith(second) && boundaryAfter(text, after + second.length));
  });
}

/**
 * Non-overlapping matches in text order, as [start, end, needleIndex]. Longer needles are
 * claimed first. Korean needles must start a word and end at a boundary or a particle;
 * Japanese needles match anywhere (Japanese has no spaces); other needles must be whole
 * words. Matching ignores case.
 */
export function findMatches(needles, text) {
  const lower = text.toLowerCase();
  const taken = [];
  const order = needles.map((n, i) => i).filter((i) => needles[i]).sort((a, b) => needles[b].length - needles[a].length);
  for (const i of order) {
    const needle = needles[i].toLowerCase();
    const kind = detectLanguage(needles[i]);
    let from = 0;
    while (from < lower.length) {
      const start = lower.indexOf(needle, from);
      if (start < 0) break;
      const end = start + needle.length;
      from = end;
      let ok;
      if (kind === 'ko') ok = boundaryBefore(text, start) && endsKoreanWord(text, end, [...needles[i]].length === 1);
      else if (kind === 'ja') ok = true;
      else ok = boundaryBefore(text, start) && boundaryAfter(text, end);
      if (!ok || taken.some(([s, e]) => start < e && s < end)) continue;
      taken.push([start, end, i]);
    }
  }
  return taken.sort((a, b) => a[0] - b[0]);
}

/** Replaces misrecognitions with their terms in a final caption. */
export function correct(text, entries) {
  const needles = [];
  const terms = [];
  for (const entry of usable(entries)) {
    for (const variant of entry.variants) {
      if (variant.toLowerCase() === entry.term.toLowerCase()) continue;
      needles.push(variant);
      terms.push(entry.term);
    }
  }
  const found = findMatches(needles, text);
  let result = text;
  for (const [start, end, i] of found.reverse()) result = result.slice(0, start) + terms[i] + result.slice(end);
  return result;
}

/** The fixed form of an entry in `target`: its rendering, or the term itself when the term
 *  is already in that language. Empty when the entry has nothing fixed for `target`. */
function renderingFor(entry, target) {
  if (entry[target]) return entry[target];
  return detectLanguage(entry.term) === target ? entry.term : '';
}

/**
 * Swaps every glossary form found in `source` text for a placeholder when the entry has a
 * fixed form in `target`. A form shared by entries with different renderings ("사과":
 * apple, apology) is left for the translator, which can pick the meaning from the
 * sentence. Returns { text, renderings } or null when nothing was protected.
 */
export function protect(source, entries, target) {
  if (!source || source.toUpperCase().includes(MARKER)) return null;
  const needles = [];
  const renderings = [];
  const renderingsByForm = new Map();
  for (const entry of usable(entries)) {
    const rendering = renderingFor(entry, target);
    if (!rendering) continue;
    const forms = new Set([entry.term, ...LANGUAGE_CODES.map((code) => entry[code])].filter(Boolean));
    for (const form of forms) {
      if (form.toLowerCase() === rendering.toLowerCase()) continue;
      const key = form.toLowerCase();
      if (!renderingsByForm.has(key)) renderingsByForm.set(key, new Set());
      renderingsByForm.get(key).add(rendering.toLowerCase());
      needles.push(form);
      renderings.push(rendering);
    }
  }
  const ambiguous = (form) => renderingsByForm.get(form.toLowerCase()).size > 1;
  const found = findMatches(needles.map((n) => (ambiguous(n) ? '' : n)), source);
  if (found.length === 0) return null;
  let text = source;
  const kept = found.map(([, , i]) => renderings[i]);
  for (let offset = found.length - 1; offset >= 0; offset--) {
    const [start, end] = found[offset];
    text = text.slice(0, start) + token(offset) + text.slice(end);
  }
  return { text, renderings: kept };
}

// Korean particles that depend on the final consonant: [after a consonant, after a vowel].
const PARTICLES = [['으로', '로'], ['을', '를'], ['은', '는'], ['이', '가'], ['과', '와']];
const isHangulSyllable = (ch) => ch !== undefined && ch.codePointAt(0) >= 0xac00 && ch.codePointAt(0) <= 0xd7a3;

/** The translator chose a particle for the placeholder's sound; re-pick it for the
 *  rendering's final consonant. Returns [endIndex, particle]. */
function particleAfter(text, index, rendering) {
  const last = [...rendering].pop();
  if (!isHangulSyllable(last)) return [index, ''];
  const batchim = (last.codePointAt(0) - 0xac00) % 28;
  const rest = text.slice(index);
  for (const [consonant, vowel] of PARTICLES) {
    for (const form of [consonant, vowel]) {
      if (!rest.startsWith(form)) continue;
      const end = index + form.length;
      if (isHangulSyllable(text[end])) continue;
      const vowelForm = consonant === '으로' ? (batchim === 0 || batchim === 8) : batchim === 0;
      return [end, vowelForm ? vowel : consonant];
    }
  }
  return [index, ''];
}

/** Puts the fixed renderings back, or returns null when the translator did not keep every
 *  placeholder exactly once. */
export function restore(translated, protection) {
  let result = String(translated ?? '');
  for (let index = 0; index < protection.renderings.length; index++) {
    const t = token(index);
    const at = result.indexOf(t);
    if (at < 0 || result.indexOf(t, at + t.length) >= 0) return null;
    const rendering = protection.renderings[index];
    const [end, particle] = particleAfter(result, at + t.length, rendering);
    result = result.slice(0, at) + rendering + particle + result.slice(end);
  }
  if (result.toUpperCase().includes(MARKER) || !result.trim()) return null;
  return result;
}

/** Words to pass to a speech recognizer as hints: every term and fixed rendering. */
export function hints(entries) {
  const words = new Set();
  for (const entry of usable(entries)) {
    for (const value of [entry.term, entry.ko, entry.en, entry.ja]) if (value) words.add(value);
  }
  return [...words];
}

// MARK: - CSV exchange

/** CSV with a header: term,ko,en,ja,variants — variants separated by "|". */
export function toCSV(entries) {
  const field = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const rows = usable(entries).map((e) => [e.term, e.ko, e.en, e.ja, e.variants.join('|')].map(field).join(','));
  return ['term,ko,en,ja,variants', ...rows].join('\n') + '\n';
}

const HEADER_NAMES = {
  ko: ['ko', 'korean', '한국어'],
  en: ['en', 'english', '영어'],
  ja: ['ja', 'japanese', '日本語', '일본어'],
  variants: ['variants', 'variant', '오인식'],
};

/**
 * Reads this extension's CSV, the Mac app's glossary export (term,korean,variants) or a
 * plain list of terms, one per line.
 */
export function parseCSV(text) {
  const rows = csvRows(String(text));
  let columns = { ko: 1, variants: 2 };
  const first = rows[0]?.[0]?.trim().toLowerCase();
  if (first && ['term', '용어', 'english', '영어'].includes(first)) {
    const header = rows.shift().map((h) => h.trim().toLowerCase());
    columns = {};
    header.forEach((name, index) => {
      if (index === 0) return;
      for (const [key, names] of Object.entries(HEADER_NAMES)) if (names.includes(name)) columns[key] = index;
    });
  }
  return rows.map((row) => {
    const get = (key) => (columns[key] !== undefined ? row[columns[key]] ?? '' : '');
    const variants = columns.variants !== undefined ? row.slice(columns.variants).join('|') : '';
    return newEntry({ term: row[0], ko: get('ko'), en: get('en'), ja: get('ja'), variants });
  }).filter((e) => e.term);
}

/** Imported entries replace existing ones with the same term; the rest are appended. */
export function merge(existing, imported) {
  const result = usable(existing);
  for (const entry of imported) {
    const index = result.findIndex((e) => e.term.toLowerCase() === entry.term.toLowerCase());
    if (index >= 0) result[index] = { ...entry, id: result[index].id };
    else result.push(entry);
  }
  return result;
}

function csvRows(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"' && field === '') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}
