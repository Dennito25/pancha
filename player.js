// player.js — reproduce la voz de la asistente, con pausa y repetir.
// Dos caminos: el audio que manda Gemini (natural) o la voz del propio teléfono (chilena).

import { LocalVoice } from './voice.js';

export class Player {
  constructor({ onState } = {}) {
    this.onState = onState || (() => {});
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.audio.setAttribute('playsinline', '');
    this.url = null;
    this.lastBlob = null;
    this.unlocked = false;
    this.lastText = '';
    this.mode = 'natural';
    this.local = new LocalVoice({ onState: (state) => this.onState(state) });

    this.audio.addEventListener('ended', () => this.onState('idle'));
    this.audio.addEventListener('pause', () => {
      if (!this.audio.ended) this.onState('paused');
    });
    this.audio.addEventListener('playing', () => this.onState('playing'));
    this.audio.addEventListener('error', () => this.onState('idle'));
  }

  // Se llama en el primer toque del micrófono: deja el audio "desbloqueado"
  // para que después Chrome deje sonar la respuesta sin otro toque.
  unlock() {
    if (this.unlocked) return;
    this.unlocked = true;
    const silence = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
    const probe = new Audio(silence);
    probe.volume = 0;
    probe.play().catch(() => {});
  }

  async play(blob) {
    if (!blob) return;
    this.lastBlob = blob;
    if (this.url) URL.revokeObjectURL(this.url);
    this.url = URL.createObjectURL(blob);
    this.audio.src = this.url;
    this.audio.currentTime = 0;
    try {
      await this.audio.play();
    } catch (error) {
      this.onState('blocked');
    }
  }

  // Lee el texto con la voz chilena del teléfono.
  playText(text, voice) {
    this.lastText = String(text || '');
    if (!this.local.supported) return false;
    return this.local.speak(this.lastText, voice);
  }

  get isPlaying() {
    return !!this.audio.src && !this.audio.paused && !this.audio.ended;
  }

  get hasAudio() {
    if (this.mode === 'local') return !!this.lastText;
    return !!this.audio.src;
  }

  async toggle() {
    if (this.mode === 'local') {
      if (this.local.paused) { this.local.resume(); return true; }
      if (this.local.speaking) { this.local.pause(); return true; }
      if (this.lastText) return this.local.speak(this.lastText);
      return false;
    }
    if (!this.audio.src) return false;
    if (this.audio.paused) {
      try { await this.audio.play(); return true; } catch (_) { return false; }
    }
    this.audio.pause();
    return true;
  }

  async replay() {
    if (this.mode === 'local') {
      if (!this.lastText) return false;
      return this.local.speak(this.lastText);
    }
    if (!this.audio.src) return false;
    this.audio.currentTime = 0;
    try { await this.audio.play(); return true; } catch (_) { return false; }
  }

  stop() {
    try { this.local.stop(); } catch (_) {}
    if (!this.audio.src) return;
    this.audio.pause();
    this.audio.currentTime = 0;
  }
}
