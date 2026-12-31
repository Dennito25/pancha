// speech.js — pasa la voz a texto con el reconocimiento del propio teléfono (Chrome).
// Así no se gasta una llamada de la API en cada turno: se manda texto, no audio.

export function speechSupported() {
  return !!(window.SpeechRecognition || window.webkitSpeechRecognition);
}

export class VoiceListener {
  constructor({ lang = 'es-CL', onPartial = null, onFinal = null, onError = null, onEnd = null } = {}) {
    this.lang = lang;
    this.onPartial = onPartial || (() => {});
    this.onFinal = onFinal || (() => {});
    this.onError = onError || (() => {});
    this.onEnd = onEnd || (() => {});
    this.recognition = null;
    this.active = false;
    this.finalText = '';
    this.gotError = false;
  }

  get isListening() {
    return this.active;
  }

  start() {
    const Engine = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Engine) throw new Error('Este teléfono no trae reconocimiento de voz.');

    this.finalText = '';
    this.gotError = false;
    const rec = new Engine();
    rec.lang = this.lang;
    rec.continuous = false;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const text = (result[0] && result[0].transcript) || '';
        if (result.isFinal) this.finalText += text;
        else interim += text;
      }
      this.onPartial((this.finalText + ' ' + interim).trim());
    };

    rec.onerror = (event) => {
      this.gotError = true;
      this.onError(event && event.error ? event.error : 'error');
    };

    rec.onend = () => {
      this.active = false;
      const text = this.finalText.trim();
      this.onEnd({ text: text, failed: this.gotError && !text });
    };

    rec.start();
    this.recognition = rec;
    this.active = true;
  }

  stop() {
    try { if (this.recognition) this.recognition.stop(); } catch (_) {}
  }

  abort() {
    try { if (this.recognition) this.recognition.abort(); } catch (_) {}
    this.active = false;
  }
}
