// OpenAI speech-to-text for one utterance (a short WAV cut at a pause).

import { ServiceError, sanitizeKey, send } from './translators.js';

export const STT_MODELS = ['gpt-4o-mini-transcribe', 'gpt-4o-transcribe', 'gpt-transcribe', 'whisper-1'];
export const DEFAULT_STT_MODEL = STT_MODELS[0];

// Phrases speech models are known to invent for near-silent audio (video outros). They are
// dropped only when they are the whole caption.
const PHANTOMS = [
  '시청해 주셔서 감사합니다', '시청해주셔서 감사합니다', '구독과 좋아요 부탁드립니다',
  'thank you for watching', 'thanks for watching', 'you',
  'ご視聴ありがとうございました',
];

export function isPhantom(text) {
  const t = String(text).toLowerCase().replace(/[\s.!?。！？,、]+/g, ' ').trim();
  return !t || PHANTOMS.includes(t);
}

export function transcriptionForm(wav, { language, model = DEFAULT_STT_MODEL, prompt } = {}) {
  const form = new FormData();
  form.append('file', new Blob([wav], { type: 'audio/wav' }), 'utterance.wav');
  form.append('model', model);
  form.append('response_format', 'json');
  if (language) form.append('language', language);
  if (prompt) form.append('prompt', prompt.slice(0, 800));
  return form;
}

/** Returns the recognized text (possibly empty). */
export async function transcribe(wav, { apiKey, language, model, prompt, fetchImpl, signal } = {}) {
  const vendor = 'OpenAI';
  if (!apiKey) throw new ServiceError(vendor, 'missingKey');
  const key = sanitizeKey(apiKey);
  if (!key) throw new ServiceError(vendor, 'invalidKey');
  const { status, data } = await send('https://api.openai.com/v1/audio/transcriptions', {
    vendor, fetchImpl, signal, timeoutMs: 45000,
    headers: { Authorization: `Bearer ${key}` },
    body: transcriptionForm(wav, { language, model, prompt }),
  });
  if (status === 429 && data?.error?.code === 'insufficient_quota') throw new ServiceError(vendor, 'quota', status);
  if (status === 401) throw new ServiceError(vendor, 'rejectedKey', status);
  if (status === 403) throw new ServiceError(vendor, 'forbidden', status);
  if (status === 429) throw new ServiceError(vendor, 'rateLimited', status);
  if (status < 200 || status >= 300) throw new ServiceError(vendor, 'http', status);
  if (typeof data?.text !== 'string') throw new ServiceError(vendor, 'invalidResponse');
  const text = data.text.trim();
  return isPhantom(text) ? '' : text;
}
