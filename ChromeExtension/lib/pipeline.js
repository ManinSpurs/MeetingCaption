// Final captions in, translated captions out: glossary fixes, language choice, protected
// translation with a plain retry when the translator mangles a placeholder.

import { chooseTarget, detectLanguage, LANGUAGES } from './languages.js';
import { correct, protect, restore } from './glossary.js';
import { translate as defaultTranslate } from './translators.js';

let nextId = 1;

export class CaptionPipeline {
  /**
   * settings: { target, alternate, provider } where provider is a key of PROVIDERS or 'none'.
   * keys: the saved credentials. glossary: entries. onUpdate(caption) is called when a
   * caption is added and again when its translation arrives or fails.
   */
  constructor({ settings, keys = {}, glossary = [], onUpdate = () => {}, translateImpl = defaultTranslate, now = () => Date.now() }) {
    this.settings = settings;
    this.keys = keys;
    this.glossary = glossary;
    this.onUpdate = onUpdate;
    this.translateImpl = translateImpl;
    this.now = now;
    this.captions = [];
    this.startedAt = now();
  }

  /** Adds a final caption. `language` is what the recognizer was told or found, if anything. */
  add(rawText, language = null) {
    const original = correct(String(rawText ?? '').trim(), this.glossary);
    if (!original) return null;
    const source = (language && LANGUAGES[language] ? language : null) || detectLanguage(original);
    const target = source ? chooseTarget(source, this.settings) : null;
    const translating = Boolean(target) && this.settings.provider && this.settings.provider !== 'none';
    const caption = {
      id: nextId++,
      at: this.now(),
      source,
      original,
      target: translating ? target : null,
      translation: '',
      status: translating ? 'translating' : 'none',
      error: '',
    };
    this.captions.push(caption);
    this.onUpdate(caption);
    // Not enumerable, so the caption can still be copied into a message.
    if (translating) Object.defineProperty(caption, 'done', { value: this.translateCaption(caption) });
    return caption;
  }

  async translateCaption(caption) {
    const request = (text) => this.translateImpl({
      provider: this.settings.provider,
      text,
      source: caption.source,
      target: caption.target,
      keys: this.keys,
    });
    try {
      const protection = protect(caption.original, this.glossary, caption.target);
      let text = null;
      if (protection) text = restore((await request(protection.text)).text, protection);
      if (text === null) text = (await request(caption.original)).text;
      caption.translation = text.trim();
      caption.status = 'done';
    } catch (error) {
      caption.status = 'error';
      caption.error = error?.message || '번역하지 못했습니다.';
    }
    this.onUpdate(caption);
    return caption;
  }

  clear() {
    this.captions = [];
    this.startedAt = this.now();
  }

  /** Plain text: each caption with its time, then its translation on the next line. */
  toText() {
    return this.captions.map((c) => {
      const time = new Date(c.at).toLocaleTimeString('ko-KR', { hour12: false });
      return c.translation ? `[${time}] ${c.original}\n    → ${c.translation}` : `[${time}] ${c.original}`;
    }).join('\n') + (this.captions.length ? '\n' : '');
  }

  /** SubRip subtitles timed from the start of the session; each cue lasts until the next. */
  toSRT() {
    const stamp = (ms) => {
      const t = Math.max(0, Math.round(ms));
      const h = String(Math.floor(t / 3600000)).padStart(2, '0');
      const m = String(Math.floor((t % 3600000) / 60000)).padStart(2, '0');
      const s = String(Math.floor((t % 60000) / 1000)).padStart(2, '0');
      return `${h}:${m}:${s},${String(t % 1000).padStart(3, '0')}`;
    };
    return this.captions.map((c, i) => {
      const start = c.at - this.startedAt;
      const next = this.captions[i + 1];
      const end = next ? Math.max(start + 500, next.at - this.startedAt) : start + 4000;
      const body = c.translation ? `${c.original}\n${c.translation}` : c.original;
      return `${i + 1}\n${stamp(start)} --> ${stamp(end)}\n${body}\n`;
    }).join('\n');
  }
}
