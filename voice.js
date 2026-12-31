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

// Orden de preferencia: Chile primero, después el español neutro y los acentos
// que más se le parecen. Cualquier voz en español sirve: si el teléfono no trae
// la chilena, igual habla en español en vez de quedarse callado.
const PREFERENCE = ['es-cl', 'es-419', 'es-mx', 'es-us', 'es-es'];

function rank(voice) {
  const lang = norm(voice);
  for (let i = 0; i < PREFERENCE.length; i += 1) {
    if (lang === PREFERENCE[i] || lang.startsWith(PREFERENCE[i])) return i;
  }
  return PREFERENCE.length;
}

export function findSpanishVoice() {
  const spanish = speechVoices().filter((voice) => norm(voice).startsWith('es'));
  if (!spanish.length) return null;
  spanish.sort((a, b) => rank(a) - rank(b) || (b.localService ? 1 : 0) - (a.localService ? 1 : 0));
  return spanish[0];
}

// Se mantiene el nombre viejo para no tocar todos los llamados: devuelve la
// mejor voz en español que tenga el teléfono (chilena si la hay).
export const findChileanVoice = findSpanishVoice;

export function anySpanishVoice() {
  return findSpanishVoice();
}

export function voiceLabel(voice) {
  if (!voice) return '';
  const name = String(voice.name || '').trim();
  const lang = String(voice.lang || '').replace('_', '-');
  if (name && lang) return name + ' (' + lang + ')';
  return name || lang;
}

// Android suele entregar la lista vacía la primera vez y llenarla después.
// Aquí se avisa cada vez que cambia la lista, y además se revisa un par de
// veces al principio por si el navegador no dispara el evento.
export function watchVoices(onChange) {
  if (!window.speechSynthesis || typeof onChange !== 'function') return () => {};
  let lastKey = '';
  const check = () => {
    const list = speechVoices();
    const key = list.map((v) => norm(v) + '|' + (v.name || '')).join(',');
    if (key === lastKey) return;
    lastKey = key;
    try { onChange(list); } catch (_) {}
  };
  try { window.speechSynthesis.addEventListener('voiceschanged', check); } catch (_) {}
  const timers = [500, 1500, 3500, 8000].map((ms) => setTimeout(check, ms));
  check();
  return () => {
    try { window.speechSynthesis.removeEventListener('voiceschanged', check); } catch (_) {}
    timers.forEach((t) => clearTimeout(t));
  };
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
