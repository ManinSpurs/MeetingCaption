// Languages the extension recognizes and translates between, with each service's code.

export const LANGUAGES = {
  ko: { label: '한국어', speech: 'ko-KR', google: 'ko', deeplSource: 'KO', deeplTarget: 'KO', papago: 'ko', english: 'Korean' },
  en: { label: 'English', speech: 'en-US', google: 'en', deeplSource: 'EN', deeplTarget: 'EN-US', papago: 'en', english: 'English' },
  ja: { label: '日本語', speech: 'ja-JP', google: 'ja', deeplSource: 'JA', deeplTarget: 'JA', papago: 'ja', english: 'Japanese' },
};

export const LANGUAGE_CODES = Object.keys(LANGUAGES);

export function isLanguage(code) {
  return Object.prototype.hasOwnProperty.call(LANGUAGES, code);
}

/** "ko-KR", "EN", "ja_JP" → "ko" / "en" / "ja"; anything else → null. */
export function normalizeLanguage(value) {
  if (typeof value !== 'string') return null;
  const code = value.replace('_', '-').split('-')[0].toLowerCase();
  return isLanguage(code) ? code : null;
}

/**
 * Guesses Korean, Japanese or English from the script of the text. Hangul means Korean,
 * kana means Japanese, Han characters without Hangul mean Japanese (Chinese is not one of
 * the three languages), and Latin letters alone mean English. Returns null for text with
 * no letters (numbers, punctuation).
 */
export function detectLanguage(text) {
  let hangul = 0;
  let kana = 0;
  let han = 0;
  let latin = 0;
  for (const ch of String(text)) {
    const c = ch.codePointAt(0);
    if ((c >= 0xac00 && c <= 0xd7a3) || (c >= 0x1100 && c <= 0x11ff) || (c >= 0x3130 && c <= 0x318f)) hangul++;
    else if ((c >= 0x3040 && c <= 0x30ff) || (c >= 0x31f0 && c <= 0x31ff) || (c >= 0xff66 && c <= 0xff9f)) kana++;
    else if ((c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf)) han++;
    else if ((c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0xc0 && c <= 0x24f)) latin++;
  }
  if (hangul > 0 && hangul >= kana) return 'ko';
  if (kana > 0) return 'ja';
  if (han > 0) return hangul > 0 ? 'ko' : 'ja';
  if (latin > 0) return 'en';
  return null;
}

/**
 * The language a caption is translated into: the chosen target, or the "same language"
 * fallback when the speaker is already speaking the target language. Null means no
 * translation for this caption.
 */
export function chooseTarget(source, settings) {
  const target = isLanguage(settings.target) ? settings.target : null;
  if (!target) return null;
  if (source !== target) return target;
  const alternate = isLanguage(settings.alternate) ? settings.alternate : null;
  return alternate && alternate !== source ? alternate : null;
}
