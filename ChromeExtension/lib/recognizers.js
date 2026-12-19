// Two ways to turn the tab's sound into captions:
// - ChromeSpeechRecognizer: Chrome's own speech recognition (Web Speech API), fed the tab's
//   audio track. Free, needs Chrome 135 or later, one fixed language per session.
// - OpenAIRecognizer: cuts the sound into utterances at pauses and sends each to OpenAI's
//   speech-to-text with the user's key. Paid, recognizes the language by itself.

import { LANGUAGES } from './languages.js';
import { downsample, encodeWav, TARGET_RATE, UtteranceSegmenter } from './audio.js';
import { transcribe } from './openai-stt.js';

export const CHROME_MIN_VERSION = 135;

export function chromeMajorVersion(nav = globalThis.navigator) {
  const brand = nav?.userAgentData?.brands?.find((b) => /Chrom(e|ium)/.test(b.brand));
  if (brand) return Number(brand.version);
  const match = /Chrom(?:e|ium)\/(\d+)/.exec(nav?.userAgent || '');
  return match ? Number(match[1]) : 0;
}

const fatalSpeechErrors = {
  'not-allowed': '크롬이 음성인식을 허용하지 않았습니다.',
  'service-not-allowed': '크롬 음성인식 서비스를 쓸 수 없습니다. 크롬 설정이나 회사 정책을 확인해 주세요.',
  'language-not-supported': '크롬 음성인식이 이 언어를 지원하지 않습니다.',
  'audio-capture': '탭 소리를 음성인식에 넘기지 못했습니다.',
};

export class ChromeSpeechRecognizer {
  constructor({ track, language, onDevice = false, onInterim = () => {}, onFinal = () => {}, onStatus = () => {}, onError = () => {} }) {
    Object.assign(this, { track, language, onDevice, onInterim, onFinal, onStatus, onError });
    this.running = false;
    this.recognition = null;
    this.failures = 0;
    this.restartTimer = null;
  }

  static supportProblem(nav = globalThis.navigator) {
    const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
    if (!SR) return '이 브라우저에는 크롬 음성인식이 없습니다. OpenAI 인식을 골라 주세요.';
    const version = chromeMajorVersion(nav);
    if (version && version < CHROME_MIN_VERSION) {
      return `크롬 ${CHROME_MIN_VERSION} 이상에서만 탭 소리를 크롬 음성인식에 넣을 수 있습니다. 지금은 ${version}입니다.`;
    }
    return null;
  }

  async start() {
    const problem = ChromeSpeechRecognizer.supportProblem();
    if (problem) throw new Error(problem);
    this.running = true;
    if (this.onDevice) await this.prepareOnDevice();
    this.open();
  }

  /** On-device recognition keeps the audio on this computer when Chrome has the language
   *  pack; otherwise the session falls back to Google's server recognition. */
  async prepareOnDevice() {
    const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
    this.useOnDevice = false;
    if (typeof SR.available !== 'function') {
      this.onStatus('이 크롬은 기기 안 인식을 지원하지 않아 서버 인식을 씁니다.');
      return;
    }
    const options = { langs: [LANGUAGES[this.language].speech], processLocally: true };
    try {
      let state = await SR.available(options);
      if ((state === 'downloadable' || state === 'downloading') && typeof SR.install === 'function') {
        this.onStatus('기기 안 인식용 언어 파일을 받는 중이에요.');
        state = (await SR.install(options)) ? 'available' : state;
      }
      this.useOnDevice = state === 'available';
      if (!this.useOnDevice) this.onStatus('이 언어는 기기 안 인식을 쓸 수 없어 서버 인식을 씁니다.');
    } catch {
      this.onStatus('기기 안 인식을 준비하지 못해 서버 인식을 씁니다.');
    }
  }

  open() {
    const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
    const recognition = new SR();
    recognition.lang = LANGUAGES[this.language].speech;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    if (this.useOnDevice && 'processLocally' in recognition) recognition.processLocally = true;
    recognition.onresult = (event) => {
      this.failures = 0;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = result[0]?.transcript ?? '';
        if (result.isFinal) this.onFinal(text, this.language);
        else interim += text;
      }
      this.onInterim(interim);
    };
    recognition.onerror = (event) => {
      if (event.error === 'no-speech' || event.error === 'aborted') return;
      if (fatalSpeechErrors[event.error]) {
        this.running = false;
        this.onError(new Error(fatalSpeechErrors[event.error]));
        return;
      }
      this.failures++;
      if (event.error === 'network') this.onStatus('크롬 음성인식 서버에 연결하지 못해 다시 시도하는 중이에요.');
    };
    // Chrome ends a session after a while or after silence; start a new one on the same track.
    recognition.onend = () => {
      this.onInterim('');
      if (!this.running) return;
      if (this.track.readyState !== 'live') { this.running = false; return; }
      if (this.failures >= 8) {
        this.running = false;
        this.onError(new Error('크롬 음성인식이 계속 실패해 멈췄습니다. 잠시 후 다시 시작해 주세요.'));
        return;
      }
      const delay = Math.min(5000, 150 * 2 ** this.failures);
      this.restartTimer = setTimeout(() => { if (this.running) this.open(); }, delay);
    };
    this.recognition = recognition;
    try {
      recognition.start(this.track);
    } catch (error) {
      this.running = false;
      this.onError(new Error(`크롬 음성인식을 시작하지 못했습니다. (${error?.name || 'Error'})`));
    }
  }

  stop() {
    this.running = false;
    clearTimeout(this.restartTimer);
    try { this.recognition?.stop(); } catch { /* already stopped */ }
    this.recognition = null;
  }
}

export class OpenAIRecognizer {
  /**
   * `context` and `source` are the AudioContext and the tab's MediaStreamAudioSourceNode.
   * `language` is 'ko' | 'en' | 'ja' or null to let the model recognize it.
   */
  constructor({ context, source, workletUrl, language, apiKey, model, prompt, pauseMs = 700, maxMs = 15000,
    transcribeImpl = transcribe, onInterim = () => {}, onFinal = () => {}, onStatus = () => {}, onError = () => {} }) {
    Object.assign(this, { context, source, workletUrl, language, apiKey, model, prompt, pauseMs, maxMs, transcribeImpl, onInterim, onFinal, onStatus, onError });
    this.running = false;
    this.sequence = 0;
    this.nextToEmit = 0;
    this.ready = new Map();
    this.inFlight = 0;
    this.speaking = false;
  }

  async start() {
    if (!this.apiKey) throw new Error('OpenAI 키가 없습니다. 설정에서 키를 저장해 주세요.');
    await this.context.audioWorklet.addModule(this.workletUrl);
    this.node = new AudioWorkletNode(this.context, 'mc-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit' });
    this.silent = this.context.createGain();
    this.silent.gain.value = 0;
    this.source.connect(this.node).connect(this.silent).connect(this.context.destination);
    this.segmenter = new UtteranceSegmenter({
      pauseMs: this.pauseMs,
      maxMs: this.maxMs,
      onUtterance: (samples) => this.send(samples),
    });
    const rate = this.context.sampleRate;
    this.node.port.onmessage = (event) => {
      if (!this.running) return;
      this.segmenter.push(downsample(event.data, rate, TARGET_RATE));
      if (this.segmenter.active !== this.speaking) {
        this.speaking = this.segmenter.active;
        this.onInterim(this.speaking || this.inFlight ? '…' : '');
      }
    };
    this.running = true;
  }

  send(samples) {
    const seq = this.sequence++;
    this.inFlight++;
    this.onInterim('…');
    const wav = encodeWav(samples, TARGET_RATE);
    this.transcribeImpl(wav, { apiKey: this.apiKey, language: this.language, model: this.model, prompt: this.prompt })
      .then((text) => this.ready.set(seq, text))
      .catch((error) => {
        this.ready.set(seq, '');
        this.onError(error, { fatal: ['missingKey', 'invalidKey', 'rejectedKey', 'forbidden', 'quota'].includes(error?.kind) });
      })
      .finally(() => {
        this.inFlight--;
        // Emit in the order the utterances were spoken.
        while (this.ready.has(this.nextToEmit)) {
          const text = this.ready.get(this.nextToEmit);
          this.ready.delete(this.nextToEmit);
          this.nextToEmit++;
          if (text) this.onFinal(text, this.language);
        }
        if (!this.inFlight && !this.speaking) this.onInterim('');
      });
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.segmenter?.flush();
    try { this.source.disconnect(this.node); } catch { /* already disconnected */ }
    try { this.node?.disconnect(); this.silent?.disconnect(); } catch { /* already disconnected */ }
    if (this.node) this.node.port.onmessage = null;
  }
}
