// Saved choices, keys and glossary. Everything is in chrome.storage.local: it stays on this
// computer's Chrome profile and is not synced to other computers.

import { DEFAULT_STT_MODEL } from './openai-stt.js';

export const DEFAULT_SETTINGS = {
  engine: 'chrome',        // 'chrome' | 'openai'
  language: 'en',          // spoken language: 'ko' | 'en' | 'ja' | 'auto' (OpenAI only)
  target: 'ko',            // translate into: 'ko' | 'en' | 'ja' | 'none'
  alternate: 'en',         // when the speaker already speaks the target: 'ko' | 'en' | 'ja' | 'none'
  provider: 'google',      // 'google' | 'deepl' | 'papago' | 'openai' | 'none'
  overlay: true,           // captions over the page
  showOriginal: true,      // original line in the overlay
  fontSize: 20,
  onDevice: false,         // Chrome recognition on this computer when possible
  sttModel: DEFAULT_STT_MODEL,
  pauseMs: 700,
};

export const KEY_FIELDS = ['googleKey', 'deeplKey', 'papagoId', 'papagoSecret', 'openaiKey'];

const storage = () => globalThis.chrome?.storage?.local;

export async function loadAll() {
  const saved = (await storage()?.get(['settings', 'keys', 'glossary'])) || {};
  return {
    settings: { ...DEFAULT_SETTINGS, ...(saved.settings || {}) },
    keys: { ...(saved.keys || {}) },
    glossary: Array.isArray(saved.glossary) ? saved.glossary : [],
  };
}

export async function saveSettings(settings) {
  await storage()?.set({ settings });
}

export async function saveKeys(keys) {
  const clean = {};
  for (const field of KEY_FIELDS) {
    const value = typeof keys[field] === 'string' ? keys[field].trim() : '';
    if (value) clean[field] = value;
  }
  await storage()?.set({ keys: clean });
  return clean;
}

export async function saveGlossary(glossary) {
  await storage()?.set({ glossary });
}

/** The settings with impossible combinations fixed: Chrome recognition needs one language. */
export function normalized(settings) {
  const s = { ...DEFAULT_SETTINGS, ...settings };
  if (s.engine === 'chrome' && s.language === 'auto') s.language = 'en';
  if (s.target === 'none') s.provider = 'none';
  return s;
}
