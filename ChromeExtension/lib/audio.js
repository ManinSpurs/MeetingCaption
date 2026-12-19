// Audio helpers for the OpenAI recognizer: resampling, WAV encoding, and a small voice
// activity detector that cuts the tab's sound into utterances at pauses.

export const TARGET_RATE = 16000;

/** Averages blocks of samples down to `toRate` (enough for speech, which needs < 8 kHz). */
export function downsample(samples, fromRate, toRate = TARGET_RATE) {
  if (fromRate === toRate) return Float32Array.from(samples);
  if (fromRate < toRate) throw new Error('upsampling is not supported');
  const ratio = fromRate / toRate;
  const length = Math.floor(samples.length / ratio);
  const out = new Float32Array(length);
  for (let i = 0; i < length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.min(samples.length, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += samples[j];
    out[i] = end > start ? sum / (end - start) : 0;
  }
  return out;
}

/** 16-bit PCM mono WAV. */
export function encodeWav(samples, rate = TARGET_RATE) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const ascii = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, 'WAVE');
  ascii(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return new Uint8Array(buffer);
}

const rms = (frame) => {
  let sum = 0;
  for (let i = 0; i < frame.length; i++) sum += frame[i] * frame[i];
  return Math.sqrt(sum / Math.max(1, frame.length));
};

/**
 * Feeds 16 kHz samples in, gets utterances out. A frame is speech when it is clearly louder
 * than the running noise floor. An utterance ends after `pauseMs` of quiet or at `maxMs`,
 * keeps `prerollMs` of sound before the first speech frame so the first syllable is not
 * clipped, and is dropped when it holds less than `minSpeechMs` of speech.
 */
export class UtteranceSegmenter {
  constructor({ rate = TARGET_RATE, frameMs = 20, pauseMs = 700, maxMs = 15000, prerollMs = 300, minSpeechMs = 250, onUtterance } = {}) {
    this.rate = rate;
    this.frameSize = Math.round((rate * frameMs) / 1000);
    this.frameMs = frameMs;
    this.pauseFrames = Math.max(1, Math.round(pauseMs / frameMs));
    this.maxFrames = Math.max(1, Math.round(maxMs / frameMs));
    this.prerollFrames = Math.round(prerollMs / frameMs);
    this.minSpeechFrames = Math.round(minSpeechMs / frameMs);
    this.onUtterance = onUtterance || (() => {});
    this.pending = new Float32Array(0);
    this.preroll = [];
    this.frames = null;
    this.speechFrames = 0;
    this.quietFrames = 0;
    this.noise = 0.003;
  }

  /** True while an utterance is being collected. */
  get active() { return this.frames !== null; }

  push(samples) {
    const joined = new Float32Array(this.pending.length + samples.length);
    joined.set(this.pending);
    joined.set(samples, this.pending.length);
    let offset = 0;
    while (offset + this.frameSize <= joined.length) {
      this.frame(joined.slice(offset, offset + this.frameSize));
      offset += this.frameSize;
    }
    this.pending = joined.slice(offset);
  }

  frame(frame) {
    const level = rms(frame);
    const speech = level > Math.max(0.008, this.noise * 3);
    if (!speech) this.noise = this.noise * 0.95 + level * 0.05;
    else this.noise = Math.min(this.noise * 1.001, 0.05);

    if (this.frames === null) {
      this.preroll.push(frame);
      if (this.preroll.length > this.prerollFrames) this.preroll.shift();
      if (!speech) return;
      this.frames = [...this.preroll];
      this.preroll = [];
      this.speechFrames = 0;
      this.quietFrames = 0;
    } else {
      this.frames.push(frame);
    }
    if (speech) { this.speechFrames++; this.quietFrames = 0; } else this.quietFrames++;
    if (this.quietFrames >= this.pauseFrames || this.frames.length >= this.maxFrames) this.flush();
  }

  /** Ends the current utterance now (on a pause, at the length limit, or on stop). */
  flush() {
    if (this.frames === null) return;
    const frames = this.quietFrames > 0 ? this.frames.slice(0, this.frames.length - Math.max(0, this.quietFrames - 5)) : this.frames;
    const enough = this.speechFrames >= this.minSpeechFrames;
    this.frames = null;
    this.speechFrames = 0;
    this.quietFrames = 0;
    if (!enough) return;
    const total = frames.reduce((n, f) => n + f.length, 0);
    const out = new Float32Array(total);
    let at = 0;
    for (const f of frames) { out.set(f, at); at += f.length; }
    this.onUtterance(out);
  }
}
