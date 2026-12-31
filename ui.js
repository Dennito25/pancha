// ui.js — la pantalla: botones, estados y conversación.

import { GeminiClient } from './gemini.js';
import { Recorder } from './recorder.js';
import { Player } from './player.js';
import { Conversation } from './conversation.js';
import { getApiKey, saveApiKey, clearApiKey, getTheme, setTheme, applyTheme } from './settings.js';

export class UI {
  constructor(config) {
    this.config = config;
    this.gemini = new GeminiClient(config);
    this.recorder = new Recorder({
      maxSeconds: config.maxRecordingSeconds,
      silenceThreshold: config.silenceThreshold
    });
    this.player = new Player({ onState: (state) => this.#onPlayerState(state) });
    this.conversation = new Conversation();
    this.state = 'idle';
    this.busy = false;
    this.el = {};
  }

  init() {
    const byId = (id) => document.getElementById(id);
    this.el = {
      name: byId('assistantName'),
      emptyName: byId('emptyName'),
      nameInSettings: byId('nameInSettings'),
      dot: byId('statusDot'),
      log: byId('log'),
      empty: byId('emptyState'),
      status: byId('status'),
      mic: byId('micBtn'),
      replay: byId('replayBtn'),
      pause: byId('pauseBtn'),
      typeBtn: byId('typeBtn'),
      textRow: byId('textRow'),
      textInput: byId('textInput'),
      textSend: byId('textSend'),
      themeBtn: byId('themeBtn'),
      settingsBtn: byId('settingsBtn'),
      sheet: byId('settings'),
      keyInput: byId('keyInput'),
      keyShow: byId('keyShow'),
      keySave: byId('keySave'),
      keyTest: byId('keyTest'),
      keyMsg: byId('keyMsg'),
      clearChat: byId('clearChat'),
      closeSettings: byId('closeSettings')
    };

    const name = this.config.assistantName;
    this.el.name.textContent = name;
    this.el.emptyName.textContent = name;
    this.el.nameInSettings.textContent = name;
    document.title = name;

    applyTheme(getTheme() || '');

    const key = getApiKey();
    if (key) this.gemini.setApiKey(key);

    this.#wire();
    this.#renderButtons();
    if (!key) {
      this.#openSettings('Hola. Para partir, pega aquí tu clave de Google AI Studio.');
    }
  }

  #wire() {
    this.el.mic.addEventListener('click', () => this.#onMic());
    this.el.replay.addEventListener('click', () => this.player.replay());
    this.el.pause.addEventListener('click', () => this.player.toggle());
    this.el.settingsBtn.addEventListener('click', () => this.#openSettings());
    this.el.closeSettings.addEventListener('click', () => this.#closeSettings());
    this.el.themeBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme');
      const next = current === 'night' ? 'day' : 'night';
      setTheme(next);
      applyTheme(next);
    });

    this.el.keySave.addEventListener('click', () => this.#saveKeyFromSheet());
    this.el.keyTest.addEventListener('click', () => this.#testKeyFromSheet());
    this.el.keyShow.addEventListener('click', () => {
      const showing = this.el.keyInput.type === 'text';
      this.el.keyInput.type = showing ? 'password' : 'text';
      this.el.keyShow.textContent = showing ? 'Ver' : 'Ocultar';
    });
    this.el.clearChat.addEventListener('click', () => {
      this.conversation.clear();
      this.el.log.innerHTML = '';
      this.el.log.appendChild(this.el.empty);
      this.el.empty.hidden = false;
      this.player.stop();
      this.#setStatus('Toca el micrófono y habla.');
      this.#renderButtons();
    });

    this.el.typeBtn.addEventListener('click', () => {
      const hidden = this.el.textRow.hidden;
      this.el.textRow.hidden = !hidden;
      this.el.typeBtn.textContent = hidden ? 'Hablar en vez de escribir' : 'Escribir en vez de hablar';
      if (hidden) this.el.textInput.focus();
    });
    this.el.textSend.addEventListener('click', () => this.#sendTyped());
    this.el.textInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); this.#sendTyped(); }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.recorder.isRecording) {
        this.recorder.cancel();
        this.#setState('idle');
        this.#setStatus('Corté la grabación porque saliste de la app.');
      }
    });
  }

  // ---------- micrófono ----------

  async #onMic() {
    if (this.busy) return;
    if (!getApiKey()) {
      this.#openSettings('Antes de hablar necesito la clave. Pégala aquí y guarda.');
      return;
    }
    this.player.unlock();

    if (this.recorder.isRecording) {
      await this.#stopAndAnswer();
      return;
    }
    if (this.player.isPlaying) this.player.stop();
    await this.#startRecording();
  }

  async #startRecording() {
    try {
      await this.recorder.start();
      this.#setState('listening');
      this.#setStatus('Te escucho… toca el micrófono cuando termines.');
    } catch (error) {
      const denied = error && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      this.#setStatus(denied
        ? 'Me falta permiso para el micrófono. Ábrelo en el candado de la barra de arriba y dale Permitir.'
        : 'No pude abrir el micrófono. Prueba de nuevo.', true);
      this.#setState('idle');
    }
  }

  async #stopAndAnswer() {
    this.busy = true;
    this.#setState('thinking');
    this.#setStatus('Un segundo…');
    let audio = null;
    try {
      audio = await this.recorder.stop();
    } catch (_) {
      audio = null;
    }

    if (!audio || audio.seconds < 0.6) {
      this.busy = false;
      this.#setState('idle');
      this.#setStatus('Fue muy corto. Aprieta el micrófono y cuéntame.');
      return;
    }
    if (audio.silent) {
      this.busy = false;
      this.#setState('idle');
      this.#setStatus('No te escuché nada. Revisa que el micrófono no esté tapado y prueba otra vez.');
      return;
    }

    this.#addTurn('voice', 'Voz · ' + Math.round(audio.seconds) + ' s');
    await this.#ask({ audioBase64: audio.base64 });
  }

  async #sendTyped() {
    const text = (this.el.textInput.value || '').trim();
    if (!text || this.busy) return;
    if (!getApiKey()) {
      this.#openSettings('Antes de conversar necesito la clave. Pégala aquí y guarda.');
      return;
    }
    this.el.textInput.value = '';
    this.#addTurn('user', text);
    this.#setState('thinking');
    this.#setStatus('Un segundo…');
    this.busy = true;
    await this.#ask({ text: text });
  }

  // ---------- conversación ----------

  async #ask(payload) {
    try {
      const result = await this.gemini.ask({
        audioBase64: payload.audioBase64 || '',
        text: payload.text || '',
        previousInteractionId: this.conversation.interactionId
      });
      this.conversation.interactionId = result.interactionId || this.conversation.interactionId;
      this.conversation.add('assistant', result.text);
      this.#addTurn('assistant', result.text);
      await this.#speak(result.text);
    } catch (error) {
      this.#showError(error);
    } finally {
      this.busy = false;
      if (this.state === 'thinking') this.#setState('idle');
      this.#renderButtons();
    }
  }

  async #speak(text) {
    this.#setState('speaking');
    this.#setStatus('Hablando…');
    try {
      const voice = await this.gemini.speak(text);
      await this.player.play(voice.blob);
      this.#renderButtons();
    } catch (error) {
      console.error('Voz:', error);
      this.#setState('idle');
      this.#setStatus('Te lo dejo por escrito: ahora no pude generar la voz.');
    }
  }

  // ---------- pantalla ----------

  #addTurn(role, text) {
    if (this.el.empty && this.el.empty.parentNode) this.el.empty.remove();
    const div = document.createElement('div');
    div.className = 'turn ' + role;
    if (role === 'assistant') {
      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = this.config.assistantName;
      div.appendChild(who);
      div.appendChild(document.createTextNode(text));
    } else {
      div.textContent = text;
    }
    this.el.log.appendChild(div);
    this.el.log.scrollTop = this.el.log.scrollHeight;
    return div;
  }

  #showError(error) {
    console.error('Error:', error);
    const message = friendlyError(error);
    this.#addTurn('error', message);
    this.#setStatus(message, true);
    this.#setState('idle');
  }

  #setStatus(text, isError = false) {
    this.el.status.textContent = text;
    this.el.status.classList.toggle('error', !!isError);
  }

  #setState(state) {
    this.state = state;
    const dot = this.el.dot;
    dot.className = 'dot';
    this.el.mic.classList.remove('listening', 'busy');
    this.el.mic.disabled = false;

    if (state === 'listening') {
      dot.classList.add('live');
      this.el.mic.classList.add('listening');
    } else if (state === 'thinking') {
      dot.classList.add('think');
      this.el.mic.classList.add('busy');
      this.el.mic.disabled = true;
    } else if (state === 'speaking') {
      dot.classList.add('talk');
    }
    this.#renderButtons();
  }

  #renderButtons() {
    const hasAudio = this.player.hasAudio;
    this.el.replay.disabled = !hasAudio;
    this.el.pause.disabled = !hasAudio;
    const paused = this.player.audio.paused;
    this.el.pause.querySelector('.lbl').textContent = hasAudio && !paused ? 'Pausar' : 'Seguir';
    this.el.pause.querySelector('.glyph').textContent = hasAudio && !paused ? '❙❙' : '▶';
  }

  #onPlayerState(state) {
    if (state === 'idle') {
      this.#setState('idle');
      this.#setStatus('Toca el micrófono y habla.');
    } else if (state === 'playing') {
      this.#setState('speaking');
      this.#setStatus('Hablando…');
    } else if (state === 'paused') {
      this.#setStatus('En pausa.');
    } else if (state === 'blocked') {
      this.#setStatus('Toca ▶ Seguir para escuchar la respuesta.');
    }
    this.#renderButtons();
  }

  // ---------- ajustes ----------

  #openSettings(message = '') {
    this.el.keyInput.value = getApiKey();
    this.el.keyInput.type = 'password';
    this.el.keyShow.textContent = 'Ver';
    this.#keyMessage(message, '');
    this.el.sheet.hidden = false;
  }

  #closeSettings() {
    this.el.sheet.hidden = true;
    if (!getApiKey()) {
      this.#setStatus('Falta la clave: toca el engranaje y pégala para poder conversar.', true);
    } else if (this.state === 'idle') {
      this.#setStatus('Toca el micrófono y habla.');
    }
  }

  #saveKeyFromSheet() {
    const key = (this.el.keyInput.value || '').trim();
    if (!key) {
      this.#keyMessage('Escribe la clave primero.', 'bad');
      return;
    }
    if (!saveApiKey(key)) {
      this.#keyMessage('No pude guardarla. Revisa que el navegador deje guardar datos.', 'bad');
      return;
    }
    this.gemini.setApiKey(key);
    this.#keyMessage('Clave guardada. Ya puedes conversar.', 'ok');
    this.#setStatus('Listo. Toca el micrófono y habla.');
  }

  async #testKeyFromSheet() {
    const key = (this.el.keyInput.value || '').trim();
    if (!key) { this.#keyMessage('Escribe la clave primero.', 'bad'); return; }
    saveApiKey(key);
    this.gemini.setApiKey(key);
    this.#keyMessage('Probando…', '');
    this.el.keyTest.disabled = true;
    try {
      const result = await this.gemini.testKey();
      if (result.voice && result.voice.ok) {
        this.#keyMessage('Funciona. La conversación y la voz están listas.', 'ok');
      } else {
        const detail = result.voice ? friendlyError(result.voice.error) : '';
        this.#keyMessage('La conversación funciona, pero la voz no. ' + detail, 'bad');
      }
    } catch (error) {
      this.#keyMessage(friendlyError(error), 'bad');
    } finally {
      this.el.keyTest.disabled = false;
    }
  }

  #keyMessage(text, kind) {
    this.el.keyMsg.textContent = text || '';
    this.el.keyMsg.className = 'keyMsg' + (kind ? ' ' + kind : '');
  }
}

function friendlyError(error) {
  const code = String((error && error.code) || '').toUpperCase();
  const status = (error && error.status) || 0;
  const message = String((error && error.message) || '');
  if (code === 'NO_KEY') return 'Falta la clave. Toca el engranaje y pégala.';
  if (code === 'API_KEY_INVALID' || /api key not valid|api key expired/i.test(message)) {
    return 'La clave no sirve o está vencida. Revísala en Configuración.';
  }
  if (code === 'PERMISSION_DENIED' || code === 'SERVICE_DISABLED' || status === 403) {
    return 'La clave no tiene permiso para este modelo. Revísala en AI Studio.';
  }
  if (code === 'RESOURCE_EXHAUSTED' || status === 429) {
    return 'Estoy recibiendo muchas consultas. Espera un momento y prueba otra vez.';
  }
  if (code === 'NETWORK') return 'No pude conectarme. Revisa tus datos o el wifi y prueba de nuevo.';
  if (status === 400) return 'Google no entendió el pedido. Prueba otra vez.';
  if (status >= 500) return 'Google está con problemas. Prueba en un rato.';
  return 'Algo salió mal. Prueba otra vez.';
}
