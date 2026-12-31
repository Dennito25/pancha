// voice.js — la voz chilena del propio teléfono (SpeechSynthesis del navegador).
// Suena más robótica que Gemini, pero tiene acento chileno de verdad y no gasta cuota.

export function speechVoices() {
  try {
    return window.speechSynthesis ? window.speechSynthesis.getVoices() || [] : [];
  } catch (_) {
    return [];
  }
}

const norm = (voice) => String((voice && voice.lang) || '').replace('_', '-').toLowerCase();

export function findChileanVoice() {
  const voices = speechVoices();
  const chilean = voices.filter((voice) => norm(voice).startsWith('es-cl'));
  if (chilean.length) return chilean.find((voice) => voice.localService) || chilean[0];
  return null;
}

export function anySpanishVoice() {
  const voices = speechVoices();
  return voices.find((voice) => norm(voice).startsWith('es')) || null;
}

// En algunos navegadores las voces llegan un rato después de cargar la página.
export function waitForVoices(timeoutMs = 1500) {
  return new Promise((resolve) => {
    if (!window.speechSynthesis) return resolve([]);
    const ready = speechVoices();
    if (ready.length) return resolve(ready);
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve(speechVoices());
    };
    try {
      window.speechSynthesis.addEventListener('voiceschanged', finish, { once: true });
    } catch (_) {}
    setTimeout(finish, timeoutMs);
  });
}

export class LocalVoice {
  constructor({ onState } = {}) {
    this.onState = onState || (() => {});
    this.utterance = null;
    this.lastText = '';
    this.voice = null;
  }

  get supported() {
    return !!window.speechSynthesis && typeof window.SpeechSynthesisUtterance === 'function';
  }

  speak(text, voice) {
    if (!this.supported) return false;
    const clean = String(text || '').trim();
    if (!clean) return false;
    this.lastText = clean;
    this.voice = voice || findChileanVoice() || anySpanishVoice();
    try { window.speechSynthesis.cancel(); } catch (_) {}

    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = (this.voice && this.voice.lang) || 'es-CL';
    if (this.voice) utter.voice = this.voice;
    utter.rate = 1.02;
    utter.pitch = 1.0;
    utter.onstart = () => this.onState('playing');
    utter.onend = () => { this.utterance = null; this.onState('idle'); };
    utter.onerror = () => { this.utterance = null; this.onState('idle'); };
    this.utterance = utter;
    try {
      window.speechSynthesis.speak(utter);
      return true;
    } catch (_) {
      this.utterance = null;
      return false;
    }
  }

  get speaking() {
    try { return !!window.speechSynthesis && window.speechSynthesis.speaking; } catch (_) { return false; }
  }

  get paused() {
    try { return !!window.speechSynthesis && window.speechSynthesis.paused; } catch (_) { return false; }
  }

  pause() {
    try { window.speechSynthesis.pause(); return true; } catch (_) { return false; }
  }

  resume() {
    try { window.speechSynthesis.resume(); return true; } catch (_) { return false; }
  }

  stop() {
    try { window.speechSynthesis.cancel(); } catch (_) {}
    this.utterance = null;
  }
}
