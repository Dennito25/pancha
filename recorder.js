// recorder.js — graba el micrófono y lo deja en un WAV liviano, que es lo que entiende Gemini.

import { bytesToBase64, wavHeader } from './gemini.js';

const TARGET_RATE = 16000; // 16 kHz mono: se entiende igual y pesa poco

export class Recorder {
  constructor({ maxSeconds = 30, silenceThreshold = 0.012 } = {}) {
    this.maxSeconds = maxSeconds;
    this.silenceThreshold = silenceThreshold;
    this.recorder = null;
    this.stream = null;
    this.chunks = [];
    this.startedAt = 0;
    this.timer = null;
    this.stopped = null;
    this.active = false;
  }

  get isRecording() {
    return this.active;
  }

  get seconds() {
    return this.active ? (performance.now() - this.startedAt) / 1000 : 0;
  }

  async start() {
    if (this.active) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Este navegador no deja usar el micrófono. Abre la página en Chrome.');
    }
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });

    const mime = pickMimeType();
    this.recorder = mime ? new MediaRecorder(this.stream, { mimeType: mime }) : new MediaRecorder(this.stream);
    this.chunks = [];
    this.recorder.ondataavailable = (event) => {
      if (event.data && event.data.size) this.chunks.push(event.data);
    };
    this.stopped = new Promise((resolve) => { this.recorder.onstop = () => resolve(); });
    this.recorder.start(200);
    this.startedAt = performance.now();
    this.active = true;
    this.timer = setTimeout(() => { this.stop().catch(() => {}); }, this.maxSeconds * 1000);
  }

  /**
   * Corta la grabación y devuelve el audio listo para mandar.
   * @returns {Promise<{blob: Blob, base64: string, seconds: number, peak: number, silent: boolean}|null>}
   */
  async stop() {
    if (!this.active || !this.recorder) return null;
    clearTimeout(this.timer);
    const seconds = this.seconds;
    try { this.recorder.stop(); } catch (_) {}
    await this.stopped;
    this.stream.getTracks().forEach((track) => track.stop());
    this.active = false;

    const blob = new Blob(this.chunks, { type: this.recorder.mimeType || 'audio/webm' });
    if (!blob.size) return null;

    const wav = await toWav(blob);
    return {
      blob: wav.blob,
      base64: bytesToBase64(new Uint8Array(await wav.blob.arrayBuffer())),
      seconds: seconds,
      peak: wav.peak,
      silent: wav.peak < this.silenceThreshold
    };
  }

  cancel() {
    clearTimeout(this.timer);
    if (this.recorder && this.recorder.state !== 'inactive') {
      try { this.recorder.stop(); } catch (_) {}
    }
    if (this.stream) this.stream.getTracks().forEach((track) => track.stop());
    this.active = false;
  }
}

function pickMimeType() {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  for (const type of options) {
    if (window.MediaRecorder && MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported(type)) return type;
  }
  return '';
}

// Pasa lo grabado a WAV 16 kHz mono PCM 16 bits.
async function toWav(blob) {
  const buffer = await blob.arrayBuffer();
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const ctx = new AudioCtx();
  let decoded;
  try {
    decoded = await ctx.decodeAudioData(buffer.slice(0));
  } finally {
    ctx.close().catch(() => {});
  }

  const channels = decoded.numberOfChannels;
  const length = decoded.length;
  const mono = new Float32Array(length);
  for (let c = 0; c < channels; c++) {
    const data = decoded.getChannelData(c);
    for (let i = 0; i < length; i++) mono[i] += data[i] / channels;
  }

  const ratio = decoded.sampleRate / TARGET_RATE;
  const outLength = Math.max(1, Math.floor(length / ratio));
  const resampled = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const from = Math.floor(i * ratio);
    const to = Math.min(length, Math.floor((i + 1) * ratio));
    let sum = 0;
    let count = 0;
    for (let j = from; j < to; j++) { sum += mono[j]; count++; }
    resampled[i] = count ? sum / count : 0;
  }

  let peak = 0;
  const pcm = new Int16Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const sample = Math.max(-1, Math.min(1, resampled[i]));
    peak = Math.max(peak, Math.abs(sample));
    pcm[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  const data = new Uint8Array(pcm.buffer);
  const blobOut = new Blob([wavHeader(data.length, TARGET_RATE, 1, 16), data], { type: 'audio/wav' });
  return { blob: blobOut, peak: peak };
}
