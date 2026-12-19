// Translation providers, as in the Mac app's CloudTranslation.swift, now for Korean,
// English and Japanese in any direction. Keys come from the extension's local storage and
// are sent only to the provider's own address. Error messages are fixed Korean text: the
// server's reply is never shown, so a key cannot leak through it.

import { LANGUAGES } from './languages.js';

export const PROVIDERS = {
  google: { label: 'Google Cloud Translation', keys: ['googleKey'] },
  deepl: { label: 'DeepL API', keys: ['deeplKey'] },
  papago: { label: 'Papago (NAVER Cloud)', keys: ['papagoId', 'papagoSecret'] },
  openai: { label: 'OpenAI', keys: ['openaiKey'] },
};

export const OPENAI_TRANSLATION_MODEL = 'gpt-5-mini';

export class ServiceError extends Error {
  constructor(vendor, kind, status) {
    super(message(vendor, kind, status));
    this.name = 'ServiceError';
    this.vendor = vendor;
    this.kind = kind;
    this.status = status;
  }
}

function message(vendor, kind, status) {
  switch (kind) {
    case 'missingKey': return `${vendor} 키가 없습니다. 설정에서 키를 저장해 주세요.`;
    case 'invalidKey': return `${vendor} 인증 정보 형식을 확인해 주세요.`;
    case 'rejectedKey': return `${vendor}에서 인증 정보를 거절했습니다. 키를 다시 확인해 저장해 주세요.`;
    case 'forbidden': return `${vendor} 접근이 거절됐습니다. 계정의 API 사용 설정과 결제 설정을 확인해 주세요.`;
    case 'quota': return `${vendor} 사용 한도를 초과했습니다. 계정의 사용량과 요금제를 확인해 주세요.`;
    case 'rateLimited': return `${vendor} 요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.`;
    case 'invalidResponse': return `${vendor} 응답을 읽지 못했습니다.`;
    case 'network': return `${vendor} 서버에 연결하지 못했습니다. 네트워크를 확인해 주세요.`;
    case 'timeout': return `${vendor} 응답 시간이 초과됐습니다.`;
    default: return `${vendor} 요청 실패(HTTP ${status}).`;
  }
}

/** Single-token ASCII only, so a key can never break a header. */
export function sanitizeKey(raw, minimumLength = 20) {
  const value = typeof raw === 'string' ? raw.trim() : '';
  if (value.length < minimumLength || value.length > 300) return null;
  return /^[\x21-\x7e]+$/.test(value) ? value : null;
}

/** POST JSON with a timeout; never follows a redirect, so headers stay with the provider. */
export async function send(url, { headers = {}, body, vendor, fetchImpl = globalThis.fetch, timeoutMs = 30000, signal }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort('timeout'), timeoutMs);
  const onAbort = () => controller.abort('cancelled');
  signal?.addEventListener('abort', onAbort, { once: true });
  let response;
  try {
    response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body,
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (controller.signal.aborted) throw new ServiceError(vendor, 'timeout');
    throw new ServiceError(vendor, 'network');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  let data = null;
  try { data = await response.json(); } catch { data = null; }
  return { status: response.status, data };
}

function failForStatus(vendor, status, table) {
  if (status >= 200 && status < 300) return;
  throw new ServiceError(vendor, table[status] || 'http', status);
}

const nonEmpty = (text, vendor) => {
  if (typeof text !== 'string' || !text.trim()) throw new ServiceError(vendor, 'invalidResponse');
  return text;
};

// MARK: - Requests (built separately so tests can check them without a network)

export function googleRequest(text, source, target, key) {
  const body = { q: text, target: LANGUAGES[target].google, format: 'text' };
  if (source) body.source = LANGUAGES[source].google;
  return {
    url: 'https://translation.googleapis.com/language/translate/v2',
    headers: { 'X-goog-api-key': key, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export function deeplRequest(text, source, target, key) {
  const body = { text: [text], target_lang: LANGUAGES[target].deeplTarget };
  if (source) body.source_lang = LANGUAGES[source].deeplSource;
  return {
    // Free-plan keys end in ":fx" and must use the api-free host.
    url: key.endsWith(':fx') ? 'https://api-free.deepl.com/v2/translate' : 'https://api.deepl.com/v2/translate',
    headers: { Authorization: `DeepL-Auth-Key ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export function papagoRequest(text, source, target, id, secret) {
  return {
    url: 'https://papago.apigw.ntruss.com/nmt/v1/translation',
    headers: { 'X-NCP-APIGW-API-KEY-ID': id, 'X-NCP-APIGW-API-KEY': secret, 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: source ? LANGUAGES[source].papago : 'auto', target: LANGUAGES[target].papago, text }),
  };
}

export function openaiRequest(text, source, target, key, model = OPENAI_TRANSLATION_MODEL) {
  const from = source ? LANGUAGES[source].english : 'the source language';
  const instructions = [
    `Translate the user's live meeting caption from ${from} into ${LANGUAGES[target].english}.`,
    'Reply with the translation only, no quotes or notes.',
    'Keep every placeholder like QXZ0Q exactly as written, once each.',
    'The caption may be a fragment of a longer sentence; translate it as it stands.',
  ].join(' ');
  return {
    url: 'https://api.openai.com/v1/chat/completions',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      reasoning_effort: 'minimal',
      messages: [{ role: 'developer', content: instructions }, { role: 'user', content: text }],
    }),
  };
}

// MARK: - Translate

/**
 * Translates `text` from `source` (or detected when null) into `target`.
 * Returns { text, detected } where `detected` is the source language the provider reported.
 */
export async function translate({ provider, text, source, target, keys = {}, fetchImpl, signal }) {
  const info = PROVIDERS[provider];
  if (!info) throw new Error(`unknown provider ${provider}`);
  const vendor = info.label.split(' ')[0];
  if (info.keys.some((k) => !keys[k])) throw new ServiceError(vendor, 'missingKey');
  const options = { vendor, fetchImpl, signal };

  if (provider === 'google') {
    const key = sanitizeKey(keys.googleKey);
    if (!key) throw new ServiceError(vendor, 'invalidKey');
    const r = googleRequest(text, source, target, key);
    const { status, data } = await send(r.url, { ...options, headers: r.headers, body: r.body });
    failForStatus(vendor, status, { 400: 'rejectedKey', 401: 'rejectedKey', 403: 'forbidden', 429: 'quota' });
    const t = data?.data?.translations?.[0];
    return { text: nonEmpty(t?.translatedText, vendor), detected: t?.detectedSourceLanguage || source || null };
  }
  if (provider === 'deepl') {
    const key = sanitizeKey(keys.deeplKey);
    if (!key) throw new ServiceError(vendor, 'invalidKey');
    const r = deeplRequest(text, source, target, key);
    const { status, data } = await send(r.url, { ...options, headers: r.headers, body: r.body });
    failForStatus(vendor, status, { 401: 'rejectedKey', 403: 'rejectedKey', 429: 'rateLimited', 456: 'quota' });
    const t = data?.translations?.[0];
    return { text: nonEmpty(t?.text, vendor), detected: t?.detected_source_language?.toLowerCase() || source || null };
  }
  if (provider === 'papago') {
    const id = sanitizeKey(keys.papagoId, 4);
    const secret = sanitizeKey(keys.papagoSecret);
    if (!id || !secret) throw new ServiceError(vendor, 'invalidKey');
    const r = papagoRequest(text, source, target, id, secret);
    const { status, data } = await send(r.url, { ...options, headers: r.headers, body: r.body });
    // NAVER Cloud answers 429 both for an exhausted quota and for an application that has
    // not selected the Papago Translation API.
    failForStatus(vendor, status, { 401: 'rejectedKey', 403: 'forbidden', 429: 'quota' });
    const result = data?.message?.result;
    return { text: nonEmpty(result?.translatedText, vendor), detected: result?.srcLangType || source || null };
  }
  const key = sanitizeKey(keys.openaiKey);
  if (!key) throw new ServiceError(vendor, 'invalidKey');
  const r = openaiRequest(text, source, target, key, keys.openaiTranslationModel || OPENAI_TRANSLATION_MODEL);
  const { status, data } = await send(r.url, { ...options, headers: r.headers, body: r.body });
  if (status === 429 && data?.error?.code === 'insufficient_quota') throw new ServiceError(vendor, 'quota', status);
  failForStatus(vendor, status, { 401: 'rejectedKey', 403: 'forbidden', 429: 'rateLimited' });
  return { text: nonEmpty(data?.choices?.[0]?.message?.content?.trim(), vendor), detected: source || null };
}
