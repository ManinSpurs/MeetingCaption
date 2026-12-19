// The caption panel: captures the active tab's sound, runs the chosen recognizer, translates
// final captions and shows them here and over the page. Closing the panel stops everything.

import { LANGUAGES } from './lib/languages.js';
import { hints } from './lib/glossary.js';
import { CaptionPipeline } from './lib/pipeline.js';
import { PROVIDERS } from './lib/translators.js';
import { ChromeSpeechRecognizer, OpenAIRecognizer } from './lib/recognizers.js';
import { loadAll, normalized, saveSettings } from './lib/settings.js';

const $ = (id) => document.getElementById(id);
const ui = {
  engine: $('engine'), language: $('language'), target: $('target'), alternate: $('alternate'), provider: $('provider'),
  overlay: $('overlay'), showOriginal: $('showOriginal'), onDevice: $('onDevice'), onDeviceRow: $('onDeviceRow'),
  fontSize: $('fontSize'), toggle: $('toggle'), state: $('state'), message: $('message'), tabName: $('tabName'),
  transcript: $('transcript'), empty: $('empty'), interim: $('interim'),
};

let settings;
let keys;
let glossary;
let pipeline = null;
let session = null; // { tabId, stream, context, source, recognizer }
let interimText = '';
let overlayClosed = false;
const captionNodes = new Map();

// MARK: - Settings

function applySettingsToUI() {
  for (const field of ['engine', 'language', 'target', 'alternate', 'provider']) ui[field].value = settings[field];
  ui.overlay.checked = settings.overlay;
  ui.showOriginal.checked = settings.showOriginal;
  ui.onDevice.checked = settings.onDevice;
  ui.fontSize.value = settings.fontSize;
  refreshControls();
}

function refreshControls() {
  const isChrome = ui.engine.value === 'chrome';
  ui.language.querySelector('option[value=auto]').disabled = isChrome;
  if (isChrome && ui.language.value === 'auto') ui.language.value = 'en';
  ui.onDeviceRow.hidden = !isChrome;
  const noTranslation = ui.target.value === 'none';
  ui.alternate.disabled = noTranslation;
  ui.provider.disabled = noTranslation;
  const running = Boolean(session);
  ui.engine.disabled = running;
  ui.language.disabled = running;
  ui.onDevice.disabled = running;
}

async function onSettingsChanged() {
  refreshControls();
  settings = {
    ...settings,
    engine: ui.engine.value,
    language: ui.language.value,
    target: ui.target.value,
    alternate: ui.alternate.value,
    provider: ui.provider.value,
    overlay: ui.overlay.checked,
    showOriginal: ui.showOriginal.checked,
    onDevice: ui.onDevice.checked,
    fontSize: Number(ui.fontSize.value),
  };
  await saveSettings(settings);
  if (pipeline) pipeline.settings = normalized(settings);
  if (session && settings.overlay) { overlayClosed = false; await injectOverlay(session.tabId); }
  if (session && !settings.overlay) sendToTab(session.tabId, { type: 'mc-overlay-remove' });
  else pushOverlay();
  warnAboutKeys();
}

function missingTranslationKey(s = normalized(settings)) {
  if (s.provider === 'none') return null;
  const provider = PROVIDERS[s.provider];
  return provider.keys.some((k) => !keys[k]) ? provider.label : null;
}

function warnAboutKeys() {
  if (!session) return;
  const missing = missingTranslationKey();
  if (missing) say(`${missing} 키가 없어 번역 없이 원문만 보여요. ⚙︎ 설정에서 키를 저장하면 바로 번역돼요.`, 'warn');
  else if (ui.message.classList.contains('warn')) say('');
}

// MARK: - Messages and state

function say(text, kind = '') {
  ui.message.textContent = text;
  ui.message.className = `message ${kind}`;
}

function setRunning(running) {
  ui.toggle.textContent = running ? '자막 멈추기' : '이 탭 자막 시작';
  ui.toggle.classList.toggle('stop', running);
  ui.state.textContent = running ? '듣는 중' : '대기';
  ui.state.classList.toggle('live', running);
  refreshControls();
}

// MARK: - Transcript

function renderCaption(caption) {
  ui.empty.hidden = true;
  let node = captionNodes.get(caption.id);
  if (!node) {
    node = document.createElement('div');
    node.className = 'caption';
    node.innerHTML = '<div class="meta"></div><div class="original"></div><div class="translation"></div><div class="error"></div>';
    captionNodes.set(caption.id, node);
    const atBottom = ui.transcript.scrollHeight - ui.transcript.scrollTop - ui.transcript.clientHeight < 40;
    ui.transcript.appendChild(node);
    if (atBottom) ui.transcript.scrollTop = ui.transcript.scrollHeight;
  }
  const time = new Date(caption.at).toLocaleTimeString('ko-KR', { hour12: false });
  const direction = caption.target ? ` · ${LANGUAGES[caption.source]?.label ?? '?'} → ${LANGUAGES[caption.target].label}` : '';
  node.querySelector('.meta').textContent = time + direction;
  node.querySelector('.original').textContent = caption.original;
  const translation = node.querySelector('.translation');
  translation.textContent = caption.status === 'translating' ? '번역 중…' : caption.translation;
  translation.classList.toggle('pending', caption.status === 'translating');
  node.querySelector('.error').textContent = caption.error;
  pushOverlay();
}

function setInterim(text) {
  interimText = text || '';
  ui.interim.textContent = interimText;
  pushOverlay();
}

// MARK: - Overlay on the page

async function sendToTab(tabId, message) {
  try { await chrome.tabs.sendMessage(tabId, message); } catch { /* no overlay on this page */ }
}

async function injectOverlay(tabId) {
  if (!settings.overlay) return;
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ['overlay.js'] });
    pushOverlay();
  } catch {
    say('화면 자막을 이 페이지에 띄우지 못해 패널에만 보여요. 페이지를 새로 고쳤다면 툴바 아이콘을 한 번 더 눌러 주세요.', 'warn');
  }
}

let overlayQueued = false;
function pushOverlay() {
  if (!session || !settings.overlay || overlayQueued) return;
  overlayQueued = true;
  setTimeout(() => {
    overlayQueued = false;
    if (!session) return;
    const recent = (pipeline?.captions ?? []).slice(-2).map((c) => ({
      original: c.original,
      translation: c.status === 'translating' ? '…' : c.translation,
      error: c.status === 'error' ? c.error : '',
    }));
    sendToTab(session.tabId, {
      type: 'mc-overlay', lines: recent, interim: interimText === '…' ? '' : interimText,
      fontSize: settings.fontSize, showOriginal: settings.showOriginal, reveal: !overlayClosed,
    });
  }, 60);
}

// MARK: - Start and stop

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function start() {
  say('');
  const s = normalized(settings);
  if (s.engine === 'openai' && !keys.openaiKey) {
    say('OpenAI 음성인식에는 OpenAI API 키가 필요해요. ⚙︎ 설정에서 저장해 주세요.', 'error');
    return;
  }
  if (s.engine === 'chrome') {
    const problem = ChromeSpeechRecognizer.supportProblem();
    if (problem) { say(problem, 'error'); return; }
  }
  const tab = await activeTab();
  if (!tab || /^(chrome|edge|about|chrome-extension|devtools|view-source):/.test(tab.url || '')) {
    say('크롬 설정 같은 브라우저 내부 페이지의 소리는 받을 수 없어요. 회의나 영상 탭을 열어 주세요.', 'error');
    return;
  }

  ui.toggle.disabled = true;
  let stream;
  try {
    const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id });
    stream = await navigator.mediaDevices.getUserMedia({
      audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
      video: false,
    });
  } catch (error) {
    ui.toggle.disabled = false;
    const text = String(error?.message || error);
    if (/invoked|activeTab|permission/i.test(text)) {
      say('이 탭에서 툴바의 MeetingCaption 아이콘을 한 번 누른 뒤 다시 시작해 주세요. 크롬은 아이콘을 누른 탭의 소리만 받게 해요.', 'error');
    } else if (/active stream|already/i.test(text)) {
      say('이 탭의 소리를 이미 다른 곳에서 받고 있어요. 다른 녹화·자막 확장을 끄고 다시 시도해 주세요.', 'error');
    } else {
      say('이 탭의 소리를 받지 못했어요. 탭을 새로 고친 뒤 아이콘을 다시 눌러 주세요.', 'error');
    }
    return;
  }

  // Capturing a tab mutes it; play the sound back so the meeting stays audible.
  const context = new AudioContext();
  const source = context.createMediaStreamSource(stream);
  source.connect(context.destination);
  const track = stream.getAudioTracks()[0];
  track.addEventListener('ended', () => stop('탭이 닫혔거나 소리 받기가 끝나 자막을 멈췄어요.'));

  pipeline = new CaptionPipeline({ settings: s, keys, glossary, onUpdate: renderCaption });
  const callbacks = {
    onInterim: setInterim,
    onFinal: (text, language) => pipeline?.add(text, language),
    onStatus: (text) => say(text),
    onError: (error, info = {}) => {
      if (info.fatal === false) { say(error.message, 'error'); return; }
      stop(error.message, 'error');
    },
  };
  const recognizer = s.engine === 'chrome'
    ? new ChromeSpeechRecognizer({ track, language: s.language, onDevice: s.onDevice, ...callbacks })
    : new OpenAIRecognizer({
      context, source, workletUrl: chrome.runtime.getURL('audio-worklet.js'),
      language: s.language === 'auto' ? null : s.language,
      apiKey: keys.openaiKey, model: s.sttModel, prompt: hints(glossary).join(', '), pauseMs: s.pauseMs, ...callbacks,
    });

  session = { tabId: tab.id, stream, context, source, recognizer };
  overlayClosed = false;
  ui.tabName.textContent = `듣는 탭: ${tab.title || tab.url || ''}`;
  setRunning(true);
  ui.toggle.disabled = false;
  try {
    await recognizer.start();
  } catch (error) {
    stop(error?.message || '음성인식을 시작하지 못했어요.', 'error');
    return;
  }
  await injectOverlay(tab.id);
  warnAboutKeys();
}

function stop(reason = '', kind = '') {
  if (!session) return;
  const { recognizer, stream, context, tabId } = session;
  session = null;
  try { recognizer.stop(); } catch { /* already stopped */ }
  stream.getTracks().forEach((t) => t.stop());
  context.close().catch(() => {});
  sendToTab(tabId, { type: 'mc-overlay-remove' });
  setInterim('');
  ui.tabName.textContent = '';
  setRunning(false);
  say(reason, kind);
}

// MARK: - Export

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function fileStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
}

// MARK: - Wiring

async function init() {
  ({ settings, keys, glossary } = await loadAll());
  applySettingsToUI();
  for (const field of ['engine', 'language', 'target', 'alternate', 'provider', 'overlay', 'showOriginal', 'onDevice']) {
    ui[field].addEventListener('change', onSettingsChanged);
  }
  ui.fontSize.addEventListener('input', onSettingsChanged);
  ui.toggle.addEventListener('click', () => (session ? stop('자막을 멈췄어요.') : start()));
  $('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
  $('copy').addEventListener('click', async () => {
    if (!pipeline?.captions.length) return;
    await navigator.clipboard.writeText(pipeline.toText());
    say('자막을 복사했어요.');
  });
  $('saveTxt').addEventListener('click', () => pipeline?.captions.length && download(`MeetingCaption_${fileStamp()}.txt`, pipeline.toText(), 'text/plain'));
  $('saveSrt').addEventListener('click', () => pipeline?.captions.length && download(`MeetingCaption_${fileStamp()}.srt`, pipeline.toSRT(), 'application/x-subrip'));
  $('clear').addEventListener('click', () => {
    pipeline?.clear();
    captionNodes.clear();
    ui.transcript.querySelectorAll('.caption').forEach((n) => n.remove());
    ui.empty.hidden = false;
    pushOverlay();
  });

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local') return;
    if (changes.keys) { keys = changes.keys.newValue || {}; if (pipeline) pipeline.keys = keys; warnAboutKeys(); }
    if (changes.glossary) { glossary = changes.glossary.newValue || []; if (pipeline) pipeline.glossary = glossary; }
  });
  chrome.runtime.onMessage.addListener((message, sender) => {
    // The icon was clicked again on the captured tab: Chrome lets us draw on it again.
    if (message?.type === 'mc-invoked' && session && message.tabId === session.tabId) injectOverlay(session.tabId);
    if (message?.type === 'mc-overlay-closed' && session && sender.tab?.id === session.tabId) {
      overlayClosed = true;
      say('화면 자막을 숨겼어요. 다시 보려면 ‘화면 위에 자막’을 껐다 켜 주세요.');
    }
  });
  // A page that reloads or navigates loses its overlay; put it back.
  chrome.tabs.onUpdated.addListener((tabId, info) => {
    if (session && tabId === session.tabId && info.status === 'complete') injectOverlay(tabId);
  });
  window.addEventListener('pagehide', () => stop());
}

init();
