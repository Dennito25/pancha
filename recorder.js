// recorder.js — graba el micrófono y lo deja en un WAV liviano, que es lo que entiende Gemini.
// También puede cortar sola cuando él deja de hablar (modo manos libres).

import { bytesToBase64, wavHeader } from './gemini.js';

const TARGET_RATE = 16000; // 16 kHz mono: se entiende igual y pesa poco

export class Recorder {
  constructor({ maxSeconds = 30, silenceThreshold = 0.012, autoStop = null, onAutoStop = null, onTooMuchSilence = null } = {}) {
    this.maxSeconds = maxSeconds;
    this.silenceThreshold = silenceThreshold;
    this.autoStop = autoStop;          // { silenceToStopMs, minSpeechMs }
    this.onAutoStop = onAutoStop;      // se llama cuando corta sola
    this.onTooMuchSilence = onTooMuchSilence; // se llama si pasa mucho rato sin que hable
    this.recorder = null;
    this.stream = null;
    this.chunks = [];
    this.startedAt = 0;
    this.timer = null;
    this.stopped = null;
    this.active = false;
    this.watchTimer = null;
    this.audioCtx = null;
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
    if (this.autoStop) this.#watchVoice();
  }

  // Vigila el volumen para cortar sola cuando él deja de hablar.
  #watchVoice() {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.audioCtx = new Ctx();
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      const analyser = this.audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(analyser);
      const data = new Uint8Array(analyser.fftSize);

      let spokeMs = 0;
      let silenceMs = 0;
      let totalSilenceMs = 0;
      const silenceToStop = (this.autoStop && this.autoStop.silenceToStopMs) || 1300;
      const minSpeech = (this.autoStop && this.autoStop.minSpeechMs) || 350;
      const loud = 0.02;

      this.watchTimer = setInterval(() => {
        if (!this.active) return;
        analyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        if (rms > loud) {
          spokeMs += 120;
          silenceMs = 0;
          totalSilenceMs = 0;
        } else {
          silenceMs += 120;
          totalSilenceMs += 120;
        }
        const idleLimit = (this.autoStop && this.autoStop.silenceWithoutSpeechMs) || 0;
        if (idleLimit && totalSilenceMs >= idleLimit) {
          this.#stopWatching();
          if (typeof this.onTooMuchSilence === 'function') this.onTooMuchSilence();
          return;
        }
        if (spokeMs >= minSpeech && silenceMs >= silenceToStop) {
          this.#stopWatching();
          if (typeof this.onAutoStop === 'function') this.onAutoStop();
        }
      }, 120);
    } catch (_) {
      // sin detector de voz: se corta con el botón, como siempre
    }
  }

  #stopWatching() {
    if (this.watchTimer) clearInterval(this.watchTimer);
    this.watchTimer = null;
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
  }

  /**
   * Corta la grabación y devuelve el audio listo para mandar.
   * @returns {Promise<{blob: Blob, base64: string, seconds: number, peak: number, silent: boolean}|null>}
   */
  async stop() {
    if (!this.active || !this.recorder) return null;
    clearTimeout(this.timer);
    this.#stopWatching();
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
    this.#stopWatching();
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
