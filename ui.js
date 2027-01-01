// ui.js — la pantalla: botones, estados, conversación, manos libres y búsqueda.

import { GeminiClient, classify } from './gemini.js';
import { Recorder } from './recorder.js';
import { Player } from './player.js';
import { Conversation } from './conversation.js';
import { stripLinks, looksLikeSearchRequest } from './search.js';
import { VoiceListener, speechSupported } from './speech.js';
import { findChileanVoice, voiceLabel, watchVoices } from './voice.js';
import { searchWeb, contextBlock, probarBuscador } from './freesearch.js';
import { claveDeMisCarreras, claveDesdeLink } from './mckey.js';
import { getApiKey, saveApiKey, getTheme, setTheme, applyTheme, getSearchKey, saveSearchKey, keyTail } from './settings.js';
import { MODES, MODE_ORDER, getMode, detectMode, DEFAULT_MODE } from './modes.js';
import { parseRide, describeRide, ridePayload, sendRide, enqueue, getSyncKey, saveSyncKey, readQueue } from './rides.js';
import { buildSystemPrompt, getCustomPersonality, saveCustomPersonality, resetPersonality, DEFAULT_PERSONALITY } from './personality.js';
import { listNotes, listByKind, listForMode, addNote, moveNote, removeNote, removeLastNote, clearNotes, totalChars, setNoteMode } from './memory.js';

const HANDS_FREE_KEY = 'pancha.handsFree';
const MAX_AUDIO_PER_CHAT = 8;

export class UI {
  constructor(config) {
    this.config = config;
    this.gemini = new GeminiClient(config);
    this.conversation = new Conversation();
    this.player = new Player({ onState: (state) => this.#onPlayerState(state) });
    this.recorder = new Recorder({
      maxSeconds: config.maxRecordingSeconds,
      silenceThreshold: config.silenceThreshold,
      onTooMuchSilence: () => this.#onTooMuchSilence()
    });
    this.wakeLock = null;
    this.state = 'idle';
    this.busy = false;
    this.handsFree = false;
    this.lastAudio = '';
    this.streak = 0;
    this.errorLock = false;
    this.listenTimer = null;
    this.wakeTimer = null;
    this.listener = null;
    this.speechBroken = 0;
    this.searchOn = readFlag('pancha.searchOn', true);
    // Con el plan gratis la voz de Google solo alcanza para unos pocos pedidos
    // al día, así que la voz del teléfono viene por defecto.
    this.voiceMode = readChoice('pancha.voiceMode', 'local');
    this.memorize = readFlag('pancha.memorize', false);
    this.mode = readChoice('pancha.mode', DEFAULT_MODE);
    this.fluid = readFlag('pancha.fluid', false);
    this.pendingRide = null;
    this.silenceSeconds = Number(readChoice('pancha.silenceSeconds', String(config.fluid.silenceSeconds))) || config.fluid.silenceSeconds;
    this.lastUserText = '';
    this.voiceCache = new Map();
    this.audioStore = new Map();
    this.turnTexts = new Map();
    this.turnSeq = 0;
    this.playingTurnId = null;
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
      modeBtnMain: byId('modeBtnMain'),
      modeBtnLabel: byId('modeBtnLabel'),
      modeSheet: byId('modeSheet'),
      modeSheetClose: byId('modeSheetClose'),
      hands: byId('handsBtn'),
      keyboardBtn: byId('keyboardBtn'),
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
      pingBtn: byId('pingBtn'),
      pingMsg: byId('pingMsg'),
      searchKeyInput: byId('searchKeyInput'),
      searchKeySave: byId('searchKeySave'),
      searchKeyMsg: byId('searchKeyMsg'),
      searchKeyTest: byId('searchKeyTest'),
      keyMsg: byId('keyMsg'),
      clearChat: byId('clearChat'),
      closeSettings: byId('closeSettings'),

      tabs: Array.from(document.querySelectorAll('.tab')),
      panels: Array.from(document.querySelectorAll('.tabPanel')),
      personaInput: byId('personaInput'),
      personaSave: byId('personaSave'),
      personaReset: byId('personaReset'),
      personaMsg: byId('personaMsg'),
      memorize: byId('memorizeBtn'),
      modeBadge: byId('modeBadge'),
      appVersion: byId('appVersion'),
      updateBtn: byId('updateBtn'),
      sos: byId('sosBtn'),
      mcKeyInput: byId('mcKeyInput'),
      mcKeySave: byId('mcKeySave'),
      mcKeyMsg: byId('mcKeyMsg'),
      fluidToggle: byId('fluidToggle'),
      silenceSelect: byId('silenceSelect'),
      clearSheet: byId('clearSheet'),
      clearChatOnly: byId('clearChatOnly'),
      clearAll: byId('clearAll'),
      clearCancel: byId('clearCancel'),
      memoryExport: byId('memoryExport'),
      memoryImportBtn: byId('memoryImportBtn'),
      memoryImport: byId('memoryImport'),
      updateMsg: byId('updateMsg'),
      modeBtns: Array.from(document.querySelectorAll('.modeBtn')),
      memoryInfo: byId('memoryInfo'),
      memoryHabla: byId('memoryHabla'),
      memoryUsing: byId('memoryUsing'),
      infoCount: byId('infoCount'),
      hablaCount: byId('hablaCount'),
      memoryKind: byId('memoryKind'),
      memoryWarn: byId('memoryWarn'),
      memoryInput: byId('memoryInput'),
      memoryAdd: byId('memoryAdd'),
      memoryClear: byId('memoryClear'),
      searchToggle: byId('searchToggle'),
      voiceNatural: byId('voiceNatural'),
      voiceLocal: byId('voiceLocal'),
      voiceNote: byId('voiceNote'),
      voiceError: byId('voiceError'),
      done: byId('doneBtn')
    };

    const name = this.config.assistantName;
    this.el.name.textContent = name;
    this.el.emptyName.textContent = name;
    this.el.nameInSettings.textContent = name;
    if (this.el.appVersion) this.el.appVersion.textContent = this.config.appVersion || 'v?';
    document.title = name;

    applyTheme(getTheme() || themeForHour());
    this.#wire();
    this.#setHandsFree(readFlag(HANDS_FREE_KEY, this.config.handsFree.enabledByDefault), true);

    const key = getApiKey();
    if (key) this.gemini.setApiKey(key);
    this.#refreshPrompt();

    this.#restore();

    if (!key) {
      this.#openSettings('Hola. Para partir, pega aquí tu clave de Google AI Studio.');
    }
    this.#renderButtons();
    this.#updateMemorizeButton();
    this.#renderMemory();
    this.#applyMode(this.mode);
  }

  #wire() {
    this.el.mic.addEventListener('click', () => this.#onMic());
    if (this.el.sos) this.el.sos.addEventListener('click', () => this.#emergency());
    if (this.el.mcKeySave) {
      this.el.mcKeySave.addEventListener('click', () => {
        const pegada = claveDesdeLink(this.el.mcKeyInput.value) || this.el.mcKeyInput.value;
        const ok = saveSyncKey(pegada);
        this.el.mcKeyInput.value = '';
        if (this.el.mcKeyMsg) {
          this.el.mcKeyMsg.textContent = ok && getSyncKey()
            ? 'Clave guardada (termina en ' + keyTail(getSyncKey()) + '). Desde ahora anoto las carreras en la planilla.'
            : 'No pude guardarla.';
          this.el.mcKeyMsg.className = 'keyMsg ' + (ok && getSyncKey() ? 'ok' : 'bad');
        }
        this.#setStatus(ok && getSyncKey() ? 'Clave de Mis Carreras guardada.' : 'No pude guardar la clave.', !(ok && getSyncKey()));
      });
    }
    if (this.el.mcKeyMsg && getSyncKey()) {
      this.el.mcKeyMsg.textContent = 'Clave guardada (termina en ' + keyTail(getSyncKey()) + ').';
      this.el.mcKeyMsg.className = 'keyMsg ok';
    }
    this.#tomarClaveDeMisCarreras().catch(() => {});
    if (this.el.fluidToggle) {
      this.el.fluidToggle.checked = this.fluid;
      this.el.fluidToggle.addEventListener('change', () => this.#setFluid(this.el.fluidToggle.checked));
    }
    if (this.el.silenceSelect) {
      this.el.silenceSelect.value = String(this.silenceSeconds);
      this.el.silenceSelect.addEventListener('change', () => {
        this.silenceSeconds = Number(this.el.silenceSelect.value) || 3;
        writeChoice('pancha.silenceSeconds', String(this.silenceSeconds));
        this.#setStatus('Listo, te contesto después de ' + this.silenceSeconds + ' segundos de silencio.');
      });
    }
    if (this.el.modeBtnMain) this.el.modeBtnMain.addEventListener('click', () => this.#toggleModeSheet(true));
    if (this.el.modeSheetClose) this.el.modeSheetClose.addEventListener('click', () => this.#toggleModeSheet(false));
    if (this.el.modeSheet) this.el.modeSheet.addEventListener('click', (event) => { if (event.target === this.el.modeSheet) this.#toggleModeSheet(false); });
    this.el.hands.addEventListener('click', () => this.#setHandsFree(!this.handsFree));
    if (this.el.memorize) this.el.memorize.addEventListener('click', () => this.#toggleMemorize());
    for (const btn of this.el.modeBtns) {
      btn.addEventListener('click', () => this.#applyMode(btn.getAttribute('data-mode'), { announce: true }));
    }
    if (this.el.voiceNatural) {
      this.el.voiceNatural.addEventListener('click', () => this.#setVoiceMode('natural'));
      this.el.voiceLocal.addEventListener('click', () => this.#setVoiceMode('local'));
      this.#renderVoicePicker();
      // La lista de voces del teléfono puede llegar vacía y llenarse después:
      // cuando aparezca una voz en español se vuelve a habilitar la opción.
      this.stopVoiceWatch = watchVoices(() => this.#renderVoicePicker());
    }
    if (this.el.searchToggle) {
      this.el.searchToggle.checked = this.searchOn;
      this.el.searchToggle.addEventListener('change', () => {
        this.searchOn = !!this.el.searchToggle.checked;
        writeFlag('pancha.searchOn', this.searchOn);
        this.#setStatus(this.searchOn ? 'Búsqueda en Google activada.' : 'Búsqueda en Google desactivada.');
      });
    }
    this.el.done.addEventListener('click', () => this.#stopEverything());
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
    if (this.el.pingBtn) this.el.pingBtn.addEventListener('click', () => this.#pingConnection());
    if (this.el.searchKeySave) {
      this.el.searchKeySave.addEventListener('click', () => this.#saveSearchKeyFromSheet());
      if (this.el.searchKeyTest) this.el.searchKeyTest.addEventListener('click', () => this.#probarBuscador());
      const guardada = getSearchKey();
      if (guardada) this.el.searchKeyInput.value = guardada;
      this.#pintarEstadoBuscador(guardada);
    }
    window.addEventListener('offline', () => this.#setStatus('Se cortó la conexión. Revisa el wifi o los datos.', true));
    window.addEventListener('online', () => this.#setStatus('Volvió la conexión.'));

    this.el.keyShow.addEventListener('click', () => {
      const showing = this.el.keyInput.type === 'text';
      this.el.keyInput.type = showing ? 'password' : 'text';
      this.el.keyShow.textContent = showing ? 'Ver' : 'Ocultar';
    });
    if (this.el.updateBtn) this.el.updateBtn.addEventListener('click', () => this.#forceUpdate());
    if (this.el.clearChatOnly) this.el.clearChatOnly.addEventListener('click', () => this.#clearChat('chat'));
    if (this.el.clearAll) this.el.clearAll.addEventListener('click', () => this.#clearChat('todo'));
    if (this.el.clearCancel) this.el.clearCancel.addEventListener('click', () => this.#showClearSheet(false));
    if (this.el.memoryExport) this.el.memoryExport.addEventListener('click', () => this.#exportMemory());
    if (this.el.memoryImportBtn && this.el.memoryImport) {
      this.el.memoryImportBtn.addEventListener('click', () => this.el.memoryImport.click());
      this.el.memoryImport.addEventListener('change', () => this.#importMemory());
    }
    this.el.clearChat.addEventListener('click', () => this.#showClearSheet(true));
    for (const tab of this.el.tabs) {
      tab.addEventListener('click', () => this.#showTab(tab.getAttribute('data-tab')));
    }
    this.el.personaSave.addEventListener('click', () => this.#savePersonality());
    this.el.personaReset.addEventListener('click', () => this.#resetPersonality());
    this.el.memoryAdd.addEventListener('click', () => this.#addNote());
    this.el.memoryInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); this.#addNote(); }
    });
    this.el.memoryClear.addEventListener('click', () => this.#clearNotes());


    this.el.keyboardBtn.addEventListener('click', () => {
      const hidden = this.el.textRow.hidden;
      this.el.textRow.hidden = !hidden;
      if (hidden) this.el.textInput.focus();
    });
    this.el.textSend.addEventListener('click', () => this.#sendTyped());
    this.el.textInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') { event.preventDefault(); this.#sendTyped(); }
    });

    // Si el service worker cambia a una versión nueva, la página se recarga una vez.
    if ('serviceWorker' in navigator) {
      const habiaControl = !!navigator.serviceWorker.controller;
      // Pregunta al abrir si hay una versión nueva; así entra en la primera apertura.
      navigator.serviceWorker.getRegistration()
        .then((reg) => { if (reg) reg.update().catch(() => {}); })
        .catch(() => {});
      let recargando = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!habiaControl || recargando) return;
        try {
          if (sessionStorage.getItem('pancha.swReload') === '1') return;
          sessionStorage.setItem('pancha.swReload', '1');
        } catch (_) {}
        recargando = true;
        location.reload();
      });
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.handsFree) this.#acquireWakeLock();
      if (document.hidden) {
        this.#clearListenTimer();
        if (this.recorder.isRecording) {
          this.recorder.cancel();
          this.#setState('idle');
          this.#setStatus('Corté la grabación porque saliste de la app.');
        }
      }
    });
  }

  // ---------- micrófono ----------

  async #onMic() {
    if (this.busy) return;
    this.errorLock = false;
    this.streak = 0;
    if (!getApiKey()) {
      this.#openSettings('Antes de hablar necesito la clave. Pégala aquí y guarda.');
      return;
    }
    this.player.unlock();

    if (this.listener && this.listener.isListening) {
      this.listener.stop();
      return;
    }
    if (this.recorder.isRecording) {
      await this.#stopAndAnswer();
      return;
    }
    this.#clearListenTimer();
    if (this.player.isPlaying) this.player.stop();
    await this.#startListening();
  }

  async #startListening() {
    if (this.busy || this.recorder.isRecording) return;
    this.#clearListenTimer();

    // En conversación fluida manda el silencio de él (3, 4 o 5 segundos), así que se
    // graba y se corta solo, sin depender de cuándo corta el reconocimiento del teléfono.
    if (this.fluid) {
      await this.#startRecorder();
      return;
    }

    // Primero el reconocimiento de voz del teléfono: no gasta cuota de la API.
    if (speechSupported() && this.speechBroken < 2) {
      try {
        this.#startSpeech();
        return;
      } catch (_) {
        this.speechBroken += 1;
      }
    }
    await this.#startRecorder();
  }

  #startSpeech() {
    if (this.listener && this.listener.isListening) return;
    const listener = new VoiceListener({
      lang: 'es-CL',
      onPartial: (text) => {
        if (text) this.#setStatus('Te escucho… ' + text.slice(-60));
      },
      onError: (code) => {
        this.speechBroken += 1;
        if (/not-allowed|service-not-allowed|audio-capture/.test(String(code))) this.speechBroken = 5;
      },
      // Si el aviso llega tarde (ya cambiamos de turno), se ignora.
      onEnd: (result) => { if (this.listener === listener) this.#onSpeechEnd(result); }
    });
    this.listener = listener;
    listener.start();
    this.#setState('listening');
    this.#setStatus(this.handsFree ? 'Te escucho… habla no más.' : 'Te escucho… toca el micrófono cuando termines.');
    vibrate(35);
    // El reconocimiento del teléfono se corta solo al quedarse callado; este es el tope de seguridad.
    this.listenTimer = setTimeout(() => {
      if (this.listener && this.listener.isListening) this.listener.stop();
    }, 12000);
  }

  #onSpeechEnd(result) {
    this.#clearListenTimer();
    this.listener = null;
    if (this.state !== 'listening') return;
    const text = (result && result.text) || '';
    if (!text) {
      this.speechBroken += 1;
      this.#setState('idle');
      if (result && result.failed) {
        this.#setStatus('No te pude entender con el reconocimiento del teléfono. Prueba otra vez.');
      } else {
        this.#setStatus('No te escuché nada. Aprieta el micrófono y cuéntame.');
      }
      this.#renderButtons();
      return;
    }
    vibrate(15);
    this.lastAudio = '';
    this.#addTurn('user', text);
    if (this.#handleUserText(text)) { this.#renderButtons(); this.#maybeListenAgain(); return; }
    this.busy = true;
    this.#setState('thinking');
    this.#setStatus('Un segundo…');
    this.#ask({ text: text });
  }

  async #startRecorder() {
    try {
      const auto = this.fluid
        ? {
          silenceToStopMs: this.silenceSeconds * 1000,
          minSpeechMs: 400,
          silenceWithoutSpeechMs: this.config.fluid.silenceWithoutSpeechMs
        }
        : (this.handsFree ? this.config.handsFree : null);
      this.recorder.autoStop = auto;
      this.recorder.onAutoStop = () => { this.#stopAndAnswer(); };
      await this.recorder.start();
      this.#setState('listening');
      this.#setStatus(this.fluid
        ? 'Te escucho… habla no más; cuando te calles ' + this.silenceSeconds + ' segundos, te contesto.'
        : this.handsFree
          ? 'Te escucho… habla no más, yo corto sola.'
          : 'Te escucho… toca el micrófono cuando termines.');
      vibrate(35);
    } catch (error) {
      const denied = error && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      this.#setStatus(denied
        ? 'Me falta permiso para el micrófono. Ábrelo en el candado de la barra de arriba y dale Permitir.'
        : 'No pude abrir el micrófono. Prueba de nuevo.', true);
      this.#setState('idle');
      this.#setHandsFree(false);
    }
  }

  async #stopAndAnswer() {
    if (this.busy) return;
    this.busy = true;
    vibrate(15);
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

    this.lastAudio = audio.base64;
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
    this.lastAudio = '';
    this.#addTurn('user', text);
    if (/^\s*(listo|chao|chau|cállate|callate|para|ya basta|basta|silencio)\b/i.test(text)) {
      this.#stopEverything();
      this.#addTurn('assistant', 'Ya, listo. Cualquier cosa me tocas el micrófono.');
      return;
    }
    if (this.#handleUserText(text)) { this.#renderButtons(); this.#maybeListenAgain(); return; }
    this.#setState('thinking');
    this.#setStatus('Un segundo…');
    this.busy = true;
    await this.#ask({ text: text });
  }

  // ---------- audio de cada mensaje ----------

  #buildTurnActions(turnId) {
    const bar = document.createElement('div');
    bar.className = 'turnActions';

    const listen = document.createElement('button');
    listen.type = 'button';
    listen.className = 'turnBtn play';
    listen.setAttribute('aria-label', 'Escuchar de nuevo este mensaje');
    listen.title = 'Escuchar de nuevo';
    listen.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9h3.2L12 4.6v14.8L7.2 15H4V9Z"/><path d="M15.4 8.4a5.2 5.2 0 0 1 0 7.2" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
    listen.addEventListener('click', (event) => { event.stopPropagation(); this.#replayTurn(turnId); });

    const share = document.createElement('button');
    share.type = 'button';
    share.className = 'turnBtn file';
    share.textContent = 'Compartir';
    share.addEventListener('click', (event) => { event.stopPropagation(); this.#shareTurn(turnId); });

    const down = document.createElement('button');
    down.type = 'button';
    down.className = 'turnBtn file';
    down.textContent = 'Descargar';
    down.addEventListener('click', (event) => { event.stopPropagation(); this.#downloadTurn(turnId); });

    const repetir = document.createElement('button');
    repetir.type = 'button';
    repetir.className = 'turnBtn repetir';
    repetir.textContent = 'Repetir';
    repetir.addEventListener('click', (event) => { event.stopPropagation(); this.#replayTurn(turnId); });

    const shorter = document.createElement('button');
    shorter.type = 'button';
    shorter.className = 'turnBtn shorter';
    shorter.textContent = 'Más corto';
    shorter.hidden = true;
    shorter.addEventListener('click', (event) => { event.stopPropagation(); this.#askShorter(); });

    bar.appendChild(listen);
    bar.appendChild(repetir);
    bar.appendChild(shorter);
    bar.appendChild(share);
    bar.appendChild(down);
    if (this.voiceMode === 'local') { share.hidden = true; down.hidden = true; }
    return bar;
  }

  #fileNameFor(turnId, blob) {
    const el = this.el.log.querySelector('[data-turn-id="' + turnId + '"]');
    const at = Number((el && el.dataset.at) || Date.now());
    const d = new Date(at);
    const two = (n) => String(n).padStart(2, '0');
    const stamp = d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes());
    const type = (blob && blob.type) || 'audio/wav';
    const ext = /mpeg|mp3/.test(type) ? 'mp3' : /ogg/.test(type) ? 'ogg' : 'wav';
    return 'pancha-' + stamp + '.' + ext;
  }

  // Saca el audio de un mensaje: del guardado, o lo regenera si ya se liberó.
  async #ensureAudio(turnId) {
    const stored = this.audioStore.get(turnId);
    if (stored) return stored;
    const text = this.turnTexts.get(turnId);
    if (!text) return null;
    const blob = await this.#generateAudio(stripLinks(text));
    if (blob) this.#storeAudio(turnId, blob);
    return blob;
  }

  async #generateAudio(text) {
    const spoken = String(text || '').trim();
    if (!spoken) return null;
    const key = spoken.slice(0, 240);
    const cached = this.voiceCache.get(key);
    if (cached) return cached;
    const voice = await this.gemini.speak(spoken);
    if (this.voiceCache.size >= 12) this.voiceCache.clear();
    this.voiceCache.set(key, voice.blob);
    return voice.blob;
  }

  #storeAudio(turnId, blob) {
    if (!blob) return;
    this.audioStore.set(turnId, blob);
    while (this.audioStore.size > MAX_AUDIO_PER_CHAT) {
      const oldest = this.audioStore.keys().next().value;
      if (oldest === undefined || oldest === turnId) break;
      this.audioStore.delete(oldest);
    }
  }

  #markPlaying(turnId, on) {
    const el = this.el.log.querySelector('[data-turn-id="' + turnId + '"]');
    if (el) el.classList.toggle('playing', !!on);
  }

  async #replayTurn(turnId) {
    const text = this.turnTexts.get(turnId) || '';
    if (!text) return;
    if (this.player.isPlaying) this.player.stop();
    this.#markPlaying(this.playingTurnId, false);
    this.playingTurnId = turnId;

    if (this.voiceMode === 'local') {
      const chilean = findChileanVoice();
      if (chilean) {
        this.#markPlaying(turnId, true);
        this.player.mode = 'local';
        this.player.playText(stripLinks(text), chilean);
        return;
      }
    }
    const stored = this.audioStore.get(turnId);
    if (stored) {
      this.#markPlaying(turnId, true);
      this.player.mode = 'natural';
      await this.player.play(stored);
      return;
    }
    this.#setStatus('Buscando la voz de ese mensaje…');
    try {
      const blob = await this.#ensureAudio(turnId);
      if (!blob) throw new Error('sin audio');
      this.#markPlaying(turnId, true);
      this.player.mode = 'natural';
      await this.player.play(blob);
    } catch (error) {
      this.#markPlaying(turnId, false);
      if (this.#speakLocal(text)) return;
      this.#setStatus('No salió la voz de ese mensaje. Te queda por escrito.', true);
    }
  }

  async #shareTurn(turnId) {
    if (this.voiceMode === 'local') return;
    let blob = null;
    try {
      this.#setStatus('Preparando el audio…');
      blob = await this.#ensureAudio(turnId);
    } catch (_) {
      blob = null;
    }
    if (!blob) {
      this.#setStatus('No pude sacar el audio de ese mensaje.', true);
      return;
    }
    const name = this.#fileNameFor(turnId, blob);
    try {
      const file = new File([blob], name, { type: blob.type || 'audio/wav' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({ files: [file], title: this.config.assistantName });
        this.#setStatus('Listo, lo compartí.');
        return;
      }
    } catch (error) {
      if (error && error.name === 'AbortError') { this.#setStatus('Cancelaste.'); return; }
    }
    // Sin menú para compartir: se lo bajo y aviso.
    this.#downloadBlob(blob, name);
    this.#setStatus('Este navegador no tiene el menú de compartir: te lo bajé como ' + name + '.');
  }

  async #downloadTurn(turnId) {
    if (this.voiceMode === 'local') return;
    let blob = null;
    try {
      this.#setStatus('Preparando el audio…');
      blob = await this.#ensureAudio(turnId);
    } catch (_) {
      blob = null;
    }
    if (!blob) {
      this.#setStatus('No pude sacar el audio de ese mensaje.', true);
      return;
    }
    const name = this.#fileNameFor(turnId, blob);
    this.#downloadBlob(blob, name);
    this.#setStatus('Bajando ' + name + '…');
  }

  #downloadBlob(blob, name) {
    try {
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.rel = 'noopener';
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 4000);
    } catch (_) {
      this.#setStatus('No pude bajar el audio.', true);
    }
  }

  #updateFileButtons() {
    const local = this.voiceMode === 'local';
    for (const btn of this.el.log.querySelectorAll('.turnBtn.file')) btn.hidden = local;
  }

  // ---------- conversación ----------

  async #ask(payload) {
    this.stickyNote = '';
    let ok = false;
    try {
      // Búsqueda gratis (Wikipedia y DuckDuckGo), sin clave de Google ni facturación.
      const quiereBuscar = payload.search !== false && this.searchOn && looksLikeSearchRequest(payload.text || '', this.config.searchWords);
      let searchContext = '';
      let busqueda = null;
      if (quiereBuscar) {
        this.#setStatus('Buscando…');
        busqueda = await searchWeb(payload.text || '', { searchKey: getSearchKey() });
        if (busqueda.items.length) searchContext = contextBlock(payload.text || '', busqueda.items);
      }
      const result = await this.gemini.ask({
        audioBase64: payload.audioBase64 || '',
        text: payload.text || '',
        hint: payload.hint || '',
        search: false,
        searchContext,
        previousInteractionId: this.conversation.interactionId
      });
      if (quiereBuscar) {
        result.searched = !!searchContext;
        result.searchSource = searchContext ? busqueda.source : '';
        result.searchSkipped = !searchContext;
        result.searchReason = searchContext ? '' : ((busqueda && busqueda.reason) || 'vacio');
        if (searchContext) {
          const links = busqueda.items.filter((i) => i.url).map((i) => ({ url: i.url, title: i.title }));
          result.links = (result.links || []).concat(links).slice(0, 4);
        }
      }
      const memorized = this.#applyMemoryMarkers(result.text);
      result.text = memorized.text;
      const wantsEnd = /\[fin\]/i.test(result.text);
      const cleanText = result.text.replace(/\[fin\]/ig, '').trim();
      result.text = cleanText || result.text;
      this.conversation.interactionId = result.interactionId || this.conversation.interactionId;
      this.conversation.save();
      const extra = { links: result.links || [], searched: !!result.searched, degraded: !!result.degraded, searchSkipped: !!result.searchSkipped, searchReason: result.searchReason || '', searchSource: result.searchSource || '' };
      this.conversation.add('assistant', result.text, extra);
      const turnEl = this.#addTurn('assistant', result.text, extra);
      const turnId = (turnEl && turnEl.dataset && turnEl.dataset.turnId) || '';
      if (result.degraded) this.#setStatus('Me demoré un poco, pero aquí estoy.');
      ok = true;
      await this.#speak(result.text, turnId);
      if (wantsEnd) {
        this.#setHandsFree(false, true);
        this.#setStatus('Listo, cortamos. Toca el micrófono cuando quieras seguir.');
        this.errorLock = true;
      }
    } catch (error) {
      this.#showError(error);
    } finally {
      this.busy = false;
      if (this.state === 'thinking') this.#setState('idle');
      this.#renderButtons();
      this.#updateActions();
      if (ok) this.#maybeListenAgain();
    }
  }

  async #askShorter() {
    if (this.busy || !getApiKey()) return;
    this.busy = true;
    this.#setState('thinking');
    this.#setStatus('Un segundo…');
    this.#addTurn('user', 'Más corto');
    await this.#ask({ text: 'Dime lo mismo pero en una sola frase corta, sin buscar de nuevo.', search: false });
  }

  async #askAgain() {
    if (this.busy || !this.lastAudio) return;
    this.busy = true;
    this.#setState('thinking');
    this.#setStatus('Te escucho de nuevo…');
    this.#addTurn('user', 'No te entendí');
    await this.#ask({ audioBase64: this.lastAudio, hint: 'No se entendió bien la primera vez. Escucha otra vez con cuidado y respóndeme.' });
  }

  #speakLocal(text) {
    const chilean = findChileanVoice();
    if (!chilean) return false;
    try {
      this.player.mode = 'local';
      const ok = this.player.playText(String(text || ''), chilean);
      if (ok) {
        this.#setStatus('Te lo leo con la voz del teléfono.');
        // a veces el teléfono acepta el texto y no dice nada: si a los 1,3 s no arrancó, se avisa
        setTimeout(() => {
          const sono = (window.speechSynthesis && window.speechSynthesis.speaking) || this.player.hasAudio;
          if (!sono) this.#setStatus('La voz del teléfono no arrancó. Te queda por escrito.', true);
        }, 1300);
      }
      return !!ok;
    } catch (_) {
      return false;
    }
  }

  async #speak(text, turnId = '') {
    this.#setState('speaking');
    this.#setStatus('Hablando…');
    const spoken = stripLinks(text);
    const cacheKey = spoken.slice(0, 240);
    this.player.mode = this.voiceMode;
    if (this.voiceMode === 'local') {
      const chilean = findChileanVoice();
      if (chilean && this.player.playText(spoken, chilean)) return;
    }
    // Sin cupo de voz de Google: no se pide nada, se sigue con la del teléfono.
    if (this.gemini.ttsBlocked && findChileanVoice()) {
      if (this.#speakLocal(spoken)) {
        this.stickyNote = 'La voz de Google se quedó sin cupo por hoy. Te leo con la del teléfono.';
        this.#setStatus(this.stickyNote);
        return;
      }
    }
    try {
      let blob = this.voiceCache.get(cacheKey);
      if (!blob) {
        let voice = null;
        try {
          voice = await this.gemini.speak(spoken);
        } catch (error) {
          // Si el texto es muy largo y la voz falla, se prueba con el principio:
          // muchas veces el límite es el largo, no la cuota.
          if (spoken.length > 500) {
            const corte = spoken.slice(0, 500);
            const punto = corte.lastIndexOf('. ');
            const corto = (punto > 200 ? corte.slice(0, punto + 1) : corte).trim();
            if (corto.length < spoken.length) voice = await this.gemini.speak(corto);
          }
          if (!voice) throw error;
        }
        blob = voice.blob;
        if (this.voiceCache.size >= 12) this.voiceCache.clear();
        this.voiceCache.set(cacheKey, blob);
      }
      this.ttsFails = 0;
      if (turnId) this.#storeAudio(turnId, blob);
      if (turnId) { this.playingTurnId = turnId; this.#markPlaying(turnId, true); }
      this.player.mode = 'natural';
      try {
        await this.player.play(blob);
      } catch (_) {
        // el navegador no dejó sonar: al menos que lo diga la voz del teléfono
        if (!this.#speakLocal(spoken)) throw _;
      }
      this.#renderButtons();
    } catch (error) {
      console.error('Voz:', error);
      this.ttsFails = (this.ttsFails || 0) + 1;
      this.#renderVoicePicker();
      const manual = this.voiceManualAt && Date.now() - this.voiceManualAt < 60000;
      const sinCupo = error && error.code === 'TTS_QUOTA';
      // Se cambia sola solo si de verdad no hay caso: cupo agotado, o tres
      // fallas seguidas y ya pasó su intento después de elegir a mano.
      if (this.voiceMode !== 'local' && findChileanVoice() && (sinCupo || (this.ttsFails >= 3 && !manual))) {
        this.voiceMode = 'local';
        writeChoice('pancha.voiceMode', 'local');
        this.#renderVoicePicker();
        this.#updateFileButtons();
        this.stickyNote = sinCupo
          ? 'La voz de Google se quedó sin cupo por hoy, así que sigo con la del teléfono. La puedes volver a poner en Configuración.'
          : 'La voz de Google falló tres veces seguidas, así que sigo con la del teléfono. La puedes volver a poner en Configuración.';
        this.#setStatus(this.stickyNote);
      }
      // Plan B: la voz del teléfono no gasta cuota y casi siempre está.
      if (this.#speakLocal(spoken)) {
        if (this.stickyNote) this.#setStatus(this.stickyNote);
        return;
      }
      this.#setState('idle');
      this.#setStatus('No pude sacar la voz ahora. Te queda por escrito.');
      this.#renderButtons();
    }
  }

  // ---------- manos libres ----------

  #setHandsFree(on, silent = false) {
    this.handsFree = !!on;
    writeFlag(HANDS_FREE_KEY, this.handsFree);
    this.el.hands.setAttribute('aria-pressed', this.handsFree ? 'true' : 'false');
    if (!silent) {
      this.#setStatus(this.handsFree
        ? 'Manos libres activado: después de contestar vuelvo a escuchar sola.'
        : 'Manos libres desactivado.');
    }
    if (this.handsFree) {
      this.#acquireWakeLock();
      this.#setStatus('Manos libres: habla no más, yo corto sola. Toca "Listo, cortar" para parar.');
    } else {
      this.#clearListenTimer();
      this.#releaseWakeLock();
    }
    this.#renderButtons();
  }

  // ---------- cortar todo ----------

  #stopEverything() {
    this.#clearListenTimer();
    this.#releaseWakeLock();
    try { const current = this.listener; this.listener = null; if (current) current.abort(); } catch (_) {}
    try { this.recorder.cancel(); } catch (_) {}
    try { this.player.stop(); } catch (_) {}
    this.#setHandsFree(false, true);
    this.busy = false;
    this.errorLock = true;
    this.streak = 0;
    this.#setState('idle');
    this.#setStatus('Listo, cortamos. Toca el micrófono cuando quieras seguir.');
    vibrate([20, 60, 20]);
  }

  async #acquireWakeLock() {
    try {
      if (!('wakeLock' in navigator)) return;
      if (this.wakeLock) return;
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => { this.wakeLock = null; });
    } catch (_) { /* sin wake lock: la app funciona igual */ }
    // En sesiones largas el sistema puede soltarlo: se vuelve a pedir cada medio minuto.
    if (!this.wakeTimer) {
      this.wakeTimer = setInterval(() => {
        if (this.handsFree && !this.wakeLock && document.visibilityState === 'visible') this.#acquireWakeLock();
      }, 30000);
    }
  }

  #releaseWakeLock() {
    try { if (this.wakeLock) this.wakeLock.release(); } catch (_) {}
    this.wakeLock = null;
    if (this.wakeTimer) clearInterval(this.wakeTimer);
    this.wakeTimer = null;
  }

  #onTooMuchSilence() {
    this.#stopEverything();
    this.#setStatus('No te escuché nada, así que corté el manos libres.', true);
  }

  #maybeListenAgain() {
    if (!this.handsFree && !this.fluid) return;
    if (this.busy || this.errorLock) return;
    if (document.visibilityState === 'hidden') return;
    const tope = this.fluid ? this.config.fluid.maxTurnsInARow : this.config.handsFree.maxTurnsInARow;
    if (this.streak >= tope) {
      this.streak = 0;
      this.#setStatus('Corté el manos libres un rato. Toca el micrófono cuando quieras seguir.');
      return;
    }
    this.#clearListenTimer();
    this.listenTimer = setTimeout(() => {
      this.streak += 1;
      this.#startListening();
    }, this.fluid ? this.config.fluid.pauseBeforeListeningMs : this.config.handsFree.pauseBeforeListeningMs);
  }

  #clearListenTimer() {
    if (this.listenTimer) clearTimeout(this.listenTimer);
    this.listenTimer = null;
  }

  // ---------- conversación guardada ----------

  #restore() {
    let restored = false;
    try {
      restored = this.conversation.load();
    } catch (_) {
      restored = false;
    }
    if (restored && this.conversation.turns.length) {
      if (this.el.empty && this.el.empty.parentNode) this.el.empty.remove();
      for (const turn of this.conversation.turns) {
        if (turn.role === 'assistant') this.#addTurn('assistant', turn.text, { links: turn.links || [], searched: !!turn.searched, degraded: !!turn.degraded, searchSkipped: !!turn.searchSkipped, searchReason: turn.searchReason || '', searchSource: turn.searchSource || '', at: turn.at }, false);
        else if (turn.role === 'voice') this.#addTurn('voice', turn.text, {}, false);
        else this.#addTurn('user', turn.text, {}, false);
      }
      this.#setStatus('Seguimos donde quedamos.');
    } else {
      const greeting = greetingFor(this.config, new Date());
      this.#addTurn('assistant', greeting);
      this.conversation.add('assistant', greeting);
      this.#setStatus('Toca el micrófono y habla.');
    }
    this.#updateActions();
  }

  // ---------- pantalla ----------

  #addTurn(role, text, extra = {}, scroll = true) {
    if (this.el.empty && this.el.empty.parentNode) this.el.empty.remove();
    const div = document.createElement('div');
    div.className = 'turn ' + role;

    if (role === 'assistant') {
      const turnId = 't' + (++this.turnSeq);
      div.dataset.turnId = turnId;
      div.dataset.at = String((extra && extra.at) || Date.now());
      this.turnTexts.set(turnId, String(text || ''));
      div.classList.add('playable');
      div.addEventListener('click', (event) => {
        if (event.target && event.target.closest('button')) return;
        this.#replayTurn(turnId);
      });

      const who = document.createElement('span');
      who.className = 'who';
      who.textContent = this.config.assistantName;
      div.appendChild(who);
      div.appendChild(document.createTextNode(text));
      if (extra && extra.searched) {
        const note = document.createElement('span');
        note.className = 'searchNote';
        note.textContent = extra.searchSource ? 'Buscó en ' + extra.searchSource : 'Buscó en internet';
        div.appendChild(note);
      }
      if (extra && extra.searchSkipped) {
        const noSearch = document.createElement('span');
        noSearch.className = 'searchNote';
        const razon = extra.searchReason;
        if (razon === 'clave') {
          noSearch.textContent = 'El buscador rechazó la clave: revísala en Configuración';
        } else if (razon === 'sin-cupo') {
          noSearch.textContent = 'El buscador se quedó sin cupo';
        } else if (razon === 'red' || razon === 'error') {
          noSearch.textContent = 'No pude buscar ahora';
        } else {
          noSearch.textContent = 'No encontré nada en la búsqueda';
        }
        div.appendChild(noSearch);
      }
      if (extra && extra.degraded) {
        const slow = document.createElement('span');
        slow.className = 'searchNote';
        slow.textContent = 'Me demoré un poco, pero aquí estoy';
        div.appendChild(slow);
      }
      const links = (extra && extra.links) || [];
      if (links.length) div.appendChild(buildLinks(links));
      div.appendChild(this.#buildTurnActions(turnId));
    } else {
      div.textContent = text;
    }

    this.el.log.appendChild(div);
    if (scroll) this.el.log.scrollTop = this.el.log.scrollHeight;
    return div;
  }

  #updateActions() {
    // El botón "Más corto" vive en el último mensaje de Pancha, no en una fila aparte.
    const turns = this.el.log.querySelectorAll('.turn.assistant .turnBtn.shorter');
    for (const btn of turns) btn.hidden = true;
    const last = this.el.log.querySelector('.turn.assistant:last-of-type');
    const shorter = last && last.querySelector('.turnBtn.shorter');
    if (shorter) shorter.hidden = false;
  }

  #showError(error) {
    console.error('Error:', error);
    this.errorLock = true;
    const message = friendlyError(error);
    // El aviso va una sola vez, en la conversación. Antes se repetía abajo en la
    // línea de estado y se veía doble.
    this.#addTurn('error', message);
    this.#setStatus(this.handsFree ? 'Te escucho…' : 'Toca el micrófono y habla.');
    this.#setState('idle');
  }

  #setStatus(text, isError = false) {
    const limpio = String(text || '');
    this.el.status.textContent = limpio;
    this.el.status.classList.toggle('error', !!isError);
    // El aviso de "toca el micrófono" no ocupa lugar: se ve cuando hay algo que decir.
    const callado = !isError && /^toca el micrófono y habla\.?$/i.test(limpio.trim());
    this.el.status.classList.toggle('quiet', callado);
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
      vibrate(40);
    } else if (state === 'thinking') {
      vibrate([25, 70, 25]);
      dot.classList.add('think');
      this.el.mic.classList.add('busy');
      this.el.mic.disabled = true;
    } else if (state === 'speaking') {
      dot.classList.add('talk');
      vibrate(12);
    }
    this.#renderButtons();
  }

  #renderButtons() {
    const showDone = this.handsFree || this.state === 'listening' || this.state === 'speaking' || this.state === 'thinking';
    if (this.el.done) this.el.done.hidden = !showDone;
    if (this.el.modeBtnLabel) this.el.modeBtnLabel.textContent = getMode(this.mode).label;
  }

  #onPlayerState(state) {
    if (state === 'idle') {
      this.#setState('idle');
      this.#setStatus(this.handsFree ? 'Te escucho…' : 'Toca el micrófono y habla.');
      this.#maybeListenAgain();
    } else if (state === 'playing') {
      this.#setState('speaking');
      // Un aviso importante (por ejemplo, que la voz de Google no tiene cupo)
      // se muestra en vez de "Hablando…" para que no se pierda.
      this.#setStatus(this.stickyNote || 'Hablando…');
    } else if (state === 'paused') {
      this.#setStatus('En pausa.');
    } else if (state === 'blocked') {
      this.#setStatus('El navegador no dejó sonar. Toca el mensaje para escucharlo.');
    }
    this.#renderButtons();
  }

  // ---------- ajustes ----------

  // ---------- voz ----------

  #setVoiceMode(mode) {
    const chilean = findChileanVoice();
    // Lo que él elige a mano manda: se le da su intento antes de que la app
    // vuelva a cambiarse sola.
    this.voiceManualAt = Date.now();
    this.ttsFails = 0;
    if (mode === 'local' && !chilean) {
      this.#setStatus('Este navegador no tiene ninguna voz en español, así que seguimos con la natural.', true);
      this.voiceMode = 'natural';
    } else {
      this.voiceMode = mode;
    }
    writeChoice('pancha.voiceMode', this.voiceMode);
    this.player.mode = this.voiceMode;
    this.#renderVoicePicker();
    this.#updateFileButtons();
    if (this.voiceMode === 'local') {
      this.player.playText('Hola Denni, así me escucho con la voz del teléfono.');
    }
  }

  #renderVoicePicker() {
    if (!this.el.voiceNatural) return;
    const chilean = findChileanVoice();
    const local = this.voiceMode === 'local' && !!chilean;
    this.el.voiceNatural.classList.toggle('active', !local);
    this.el.voiceLocal.classList.toggle('active', local);
    this.el.voiceLocal.disabled = !chilean;
    if (chilean) {
      this.el.voiceNote.textContent = 'Voz del teléfono: ' + (voiceLabel(chilean) || 'español') + '.';
      this.el.voiceNote.className = 'hint';
    } else {
      this.el.voiceNote.textContent = 'Este navegador no trae ninguna voz en español, así que solo está la natural.';
      this.el.voiceNote.className = 'hint';
    }
    if (this.el.voiceError) {
      const ultimo = this.gemini && this.gemini.lastVoiceError;
      if (ultimo && (ultimo.code || ultimo.message)) {
        const cuando = new Date(ultimo.at).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
        const detalle = [ultimo.code, ultimo.status ? 'HTTP ' + ultimo.status : ''].filter(Boolean).join(' · ');
        this.el.voiceError.hidden = false;
        this.el.voiceError.textContent = 'Última falla de la voz de Google (' + cuando + '): ' + (detalle || ultimo.message);
      } else {
        this.el.voiceError.hidden = true;
        this.el.voiceError.textContent = '';
      }
    }
  }

  // ---------- personalidad y carpeta ----------

  #refreshPrompt() {
    try {
      this.gemini.setSystemPrompt(buildSystemPrompt({
        info: listForMode(this.mode, 'info'),
        habla: listForMode(this.mode, 'habla'),
        memorize: this.memorize,
        mode: this.mode,
        fluid: this.fluid
      }));
    } catch (error) {
      console.error('Personalidad:', error);
    }
  }

  #showTab(name) {
    for (const tab of this.el.tabs) tab.classList.toggle('active', tab.getAttribute('data-tab') === name);
    for (const panel of this.el.panels) panel.hidden = panel.getAttribute('data-panel') !== name;
  }

  #savePersonality() {
    const text = (this.el.personaInput.value || '').trim();
    const okSaved = saveCustomPersonality(text);
    if (!okSaved) {
      this.el.personaMsg.textContent = 'No pude guardarla. Revisa que el navegador deje guardar datos.';
      this.el.personaMsg.className = 'keyMsg bad';
      return;
    }
    this.#refreshPrompt();
    this.el.personaMsg.textContent = text ? 'Personalidad guardada.' : 'Quedó la personalidad original.';
    this.el.personaMsg.className = 'keyMsg ok';
    this.#setStatus('Personalidad actualizada.');
  }

  #resetPersonality() {
    resetPersonality();
    this.el.personaInput.value = DEFAULT_PERSONALITY;
    this.#refreshPrompt();
    this.el.personaMsg.textContent = 'Volvió a la personalidad original de Pancha.';
    this.el.personaMsg.className = 'keyMsg ok';
  }

  #renderMemory() {
    // Se muestran todos, con su modo a la vista; los de otros modos quedan apagados.
    const info = listByKind('info');
    const habla = listByKind('habla');
    const enModo = listForMode(this.mode, 'info').length + listForMode(this.mode, 'habla').length;
    const total = info.length + habla.length;
    if (this.el.infoCount) this.el.infoCount.textContent = String(info.length);
    if (this.el.hablaCount) this.el.hablaCount.textContent = String(habla.length);
    if (this.el.memoryUsing) {
      this.el.memoryUsing.textContent = total
        ? 'En ' + getMode(this.mode).short + ', Pancha está usando ' + enModo + ' de estos ' + total + ' recuerdos. Los de otros modos quedan apagados.'
        : 'Pancha todavía no tiene nada guardado.';
    }
    this.#renderList(this.el.memoryInfo, info, 'habla');
    this.#renderList(this.el.memoryHabla, habla, 'info');
    if (this.el.memoryWarn) {
      const chars = totalChars();
      const tooMuch = chars > 2500 || total > 40;
      this.el.memoryWarn.hidden = !tooMuch;
      if (tooMuch) {
        this.el.memoryWarn.textContent = 'Ojo: hay ' + total + ' recuerdos (' + chars + ' letras). Todo esto se le manda a Pancha en cada respuesta, así que gasta más cuota. Borra los que no uses.';
      }
    }
  }

  #renderList(box, items, otherKind) {
    if (!box) return;
    box.innerHTML = '';
    if (!items.length) {
      const empty = document.createElement('p');
      empty.className = 'memoryEmpty';
      empty.textContent = 'Nada guardado todavía.';
      box.appendChild(empty);
      return;
    }
    for (const note of items.slice().reverse()) {
      const row = document.createElement('div');
      row.className = 'memoryItem' + (note.mode && note.mode !== this.mode ? ' offMode' : '');
      const txt = document.createElement('div');
      txt.className = 'txt';
      txt.textContent = note.text;
      const when = document.createElement('span');
      when.className = 'when';
      when.textContent = new Date(note.at || Date.now()).toLocaleString('es-CL', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
      txt.appendChild(when);

      const chip = document.createElement('button');
      chip.type = 'button';
      chip.className = 'modeChip' + (note.mode ? ' mode-' + note.mode : '');
      chip.textContent = note.mode ? getMode(note.mode).label : 'Todos';
      chip.title = 'Se guardó en ' + (note.mode ? getMode(note.mode).short : 'todos los modos') + '. Toca para cambiarlo.';
      chip.setAttribute('aria-label', chip.title);
      chip.addEventListener('click', () => {
        const orden = ['', 'normal', 'tranquilo', 'choriza', 'hiper'];
        const actual = orden.indexOf(note.mode || '');
        setNoteMode(note.id, orden[(actual + 1) % orden.length]);
        this.#afterMemoryChange();
      });

      const move = document.createElement('button');
      move.className = 'move';
      move.type = 'button';
      move.title = otherKind === 'habla' ? 'Mover a Cómo habla Denni' : 'Mover a Información';
      move.setAttribute('aria-label', move.title);
      move.textContent = '⇄';
      move.addEventListener('click', () => {
        moveNote(note.id, otherKind);
        this.#afterMemoryChange();
      });

      const del = document.createElement('button');
      del.className = 'memoryDel';
      del.type = 'button';
      del.setAttribute('aria-label', 'Borrar');
      del.textContent = '✕';
      del.addEventListener('click', () => {
        removeNote(note.id);
        this.#afterMemoryChange();
      });

      row.appendChild(txt);
      row.appendChild(chip);
      row.appendChild(move);
      row.appendChild(del);
      box.appendChild(row);
    }
  }

  #addNote() {
    const text = (this.el.memoryInput.value || '').trim();
    if (!text) return;
    const kind = this.el.memoryKind ? this.el.memoryKind.value : 'info';
    addNote(text, kind);
    this.el.memoryInput.value = '';
    this.#afterMemoryChange();
    this.#setStatus(kind === 'habla' ? 'Guardado en Cómo habla Denni.' : 'Guardado en Información.');
  }

  #clearNotes() {
    clearNotes();
    this.#afterMemoryChange();
    this.#setStatus('Borré la carpeta.');
  }

  #afterMemoryChange() {
    this.#refreshPrompt();
    this.#renderMemory();
  }

  // ---------- borrar el chat guardando lo aprendido ----------

  #showClearSheet(open) {
    if (this.el.clearSheet) this.el.clearSheet.hidden = !open;
  }

  async #clearChat(modo) {
    this.#showClearSheet(false);
    const teniaCharla = !this.conversation.isEmpty;
    if (modo === 'chat' && teniaCharla) {
      this.#setStatus('Guardo lo importante de la conversación…');
      await this.#saveConversationSummary();
    }
    this.conversation.clear();
    this.audioStore.clear();
    this.turnTexts.clear();
    this.voiceCache.clear();
    this.playingTurnId = null;
    this.lastAudio = '';
    this.el.log.innerHTML = '';
    this.el.empty.hidden = false;
    this.el.log.appendChild(this.el.empty);
    this.player.stop();
    if (modo === 'todo') clearNotes();
    this.#afterMemoryChange();
    this.#updateActions();
    this.#setStatus(modo === 'todo'
      ? 'Listo, borré el chat y todo lo que sabía de ti.'
      : 'Listo, borré el chat. Lo que aprendí de ti queda en Mi carpeta.');
    this.#renderButtons();
  }

  // Antes de borrar, deja un resumen de la charla como recuerdo del modo actual.
  async #saveConversationSummary() {
    const turns = this.conversation.turns.slice(-30);
    const texto = turns.map((t) => (t.role === 'user' ? 'Denni: ' : t.role === 'assistant' ? 'Pancha: ' : '') + t.text).join('\n');
    if (!texto.trim()) return;
    let resumen = '';
    try {
      if (getApiKey()) resumen = await this.gemini.summarize(texto);
    } catch (_) {
      resumen = '';
    }
    if (!resumen) {
      // Sin clave o sin señal: al menos guarda de qué se habló, sin inventar.
      const ultimo = turns.filter((t) => t.role === 'user').slice(-2).map((t) => t.text.slice(0, 90)).join(' / ');
      if (!ultimo) return;
      resumen = 'Charla del ' + fechaCorta() + '. Temas: ' + ultimo;
    }
    const limpio = resumen.replace(/\[\[[\s\S]*?\]\]/g, '').trim().slice(0, 600);
    if (!limpio) return;
    addNote('Resumen del ' + fechaCorta() + ': ' + limpio, 'info', this.mode);
    this.#afterMemoryChange();
  }

  // ---------- respaldar y restaurar la memoria ----------

  #exportMemory() {
    const data = {
      app: 'pancha',
      version: this.config.appVersion || '',
      exported_at: new Date().toISOString(),
      memories: listNotes(),
      personality: getCustomPersonality() || ''
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const nombre = 'pancha-memoria-' + fechaCorta().replace(/[^0-9]/g, '') + '.json';
    this.#downloadBlob(blob, nombre);
    this.#setStatus('Bajé el respaldo como ' + nombre + '.');
    if (this.el.updateMsg) {
      this.el.updateMsg.textContent = 'Respaldo bajado: ' + nombre + '. Puedes guardarlo en tu Drive o mandártelo por correo.';
      this.el.updateMsg.className = 'keyMsg ok';
    }
  }

  async #importMemory() {
    const file = this.el.memoryImport && this.el.memoryImport.files && this.el.memoryImport.files[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      const lista = Array.isArray(data) ? data : (data.memories || []);
      let sumados = 0;
      for (const item of lista) {
        if (!item || !item.text) continue;
        const antes = listNotes().length;
        addNote(item.text, item.kind, item.mode || '');
        if (listNotes().length > antes) sumados += 1;
      }
      if (data && data.personality) saveCustomPersonality(data.personality);
      this.#afterMemoryChange();
      this.#setStatus('Restauré ' + sumados + ' recuerdos del respaldo.');
    } catch (_) {
      this.#setStatus('No pude leer ese archivo de respaldo.', true);
    }
    this.el.memoryImport.value = '';
  }

  // ---------- actualizar la app ----------

  async #forceUpdate() {
    if (this.el.updateMsg) {
      this.el.updateMsg.textContent = 'Buscando la versión nueva…';
      this.el.updateMsg.className = 'keyMsg';
    }
    try {
      if ('serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) {
          try { await reg.update(); } catch (_) {}
        }
      }
      const keys = await caches.keys();
      await Promise.all(keys.map((key) => caches.delete(key)));
    } catch (_) {}
    const url = new URL(location.href);
    url.searchParams.set('v', String(Date.now()));
    location.replace(url.toString());
  }

  // ---------- modos ----------

  #toggleModeSheet(open) {
    if (!this.el.modeSheet) return;
    this.el.modeSheet.hidden = !open;
  }

  #applyMode(id, { announce = false } = {}) {
    const mode = getMode(id);
    this.mode = mode.id;
    writeChoice('pancha.mode', this.mode);
    document.documentElement.setAttribute('data-mode', this.mode);
    if (this.el.modeBadge) {
      this.el.modeBadge.hidden = this.mode === 'normal';
      this.el.modeBadge.textContent = mode.short;
    }
    for (const btn of this.el.modeBtns) btn.classList.toggle('active', btn.getAttribute('data-mode') === this.mode);
    if (this.el.modeBtnLabel) this.el.modeBtnLabel.textContent = mode.label;
    this.#toggleModeSheet(false);
    if (this.gemini.setVoiceStyle) this.gemini.setVoiceStyle(mode.voiceStyle || '');
    this.#refreshPrompt();
    this.#renderMemory();
    if (announce) {
      const frase = modePhrase(this.mode);
      this.#addTurn('assistant', frase);
      this.#confirmSpoken(frase);
      this.#setStatus(mode.short + ' activado.');
    }
  }

  // ---------- modo memorizar y recuerdos ----------

  #setFluid(on) {
    this.fluid = !!on;
    writeFlag('pancha.fluid', this.fluid);
    if (this.el.fluidToggle) this.el.fluidToggle.checked = this.fluid;
    this.#refreshPrompt();
    if (this.fluid) {
      this.#setStatus('Conversación fluida: habla no más. Cuando te calles ' + this.silenceSeconds + ' segundos, te contesto sola.');
      this.#startListening();
    } else {
      this.#clearListenTimer();
      if (this.recorder.isRecording) this.recorder.cancel();
      if (this.listener && this.listener.isListening) this.listener.stop();
      this.#setState('idle');
      this.#setStatus('Conversación fluida apagada.');
    }
    this.#renderButtons();
  }

  // ---------- botón de emergencia ----------

  async #emergency() {
    const { name, phone } = this.config.emergency;
    this.#setStatus('Buscando tu ubicación para el mensaje…');
    let link = '';
    try {
      const pos = await new Promise((resolve, reject) => {
        if (!navigator.geolocation) return reject(new Error('sin gps'));
        navigator.geolocation.getCurrentPosition(resolve, reject, { timeout: 6000, maximumAge: 60000, enableHighAccuracy: true });
      });
      link = 'https://maps.google.com/?q=' + pos.coords.latitude.toFixed(5) + ',' + pos.coords.longitude.toFixed(5);
    } catch (_) {
      link = '';
    }
    const texto = link
      ? 'Hola ' + name + ', soy Denni. Estoy bien, no te asustes. Si te llega este mensaje y no te contesto, estoy por aquí: ' + link + '. Te llamo al rato.'
      : 'Hola ' + name + ', soy Denni. Estoy bien, no te asustes. No pude sacar mi ubicación, pero si no te contesto, llámame.';
    const url = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(texto);
    try {
      window.open(url, '_blank', 'noopener');
    } catch (_) {
      location.href = url;
    }
    this.#setStatus('Abrí WhatsApp con el mensaje y tu ubicación. Solo tienes que apretar enviar.');
  }

  async #saveRide(ride) {
    const payload = ridePayload(ride);
    this.#addTurn('assistant', 'Anotada: ' + describeRide(ride) + '.');
    this.#confirmSpoken('Anotada, mi rey.');
    this.#logRide(payload);
    const res = await sendRide(payload);
    let aviso = '';
    let malo = false;
    if (res.ok) {
      aviso = 'Carrera anotada en la planilla de Mis Carreras.';
    } else if (res.sinClave) {
      enqueue(payload);
      aviso = 'La guardé acá. Falta la clave de Mis Carreras para que se anote en la planilla.';
      malo = true;
    } else {
      enqueue(payload);
      aviso = 'No pude llegar a la planilla (' + (res.error || 'sin señal') + '). Quedó guardada y la mando después.';
      malo = true;
    }
    this.#setStatus(aviso, malo);
    // que el aviso no lo borre el "toca el micrófono" cuando termina de hablar
    setTimeout(() => { if (this.state === 'idle') this.#setStatus(aviso, malo); }, 1500);
  }

  #logRide(payload) {
    try {
      const raw = localStorage.getItem('pancha.ridesLog');
      const lista = raw ? JSON.parse(raw) : [];
      lista.push(payload);
      localStorage.setItem('pancha.ridesLog', JSON.stringify(lista.slice(-200)));
    } catch (_) {}
  }

  #closeShift() {
    let lista = [];
    try { lista = JSON.parse(localStorage.getItem('pancha.ridesLog') || '[]'); } catch (_) { lista = []; }
    const hoy = new Date();
    const dos = (n) => String(n).padStart(2, '0');
    const fecha = dos(hoy.getDate()) + '-' + dos(hoy.getMonth() + 1) + '-' + hoy.getFullYear();
    const deHoy = lista.filter((r) => r.fecha === fecha);
    if (!deHoy.length) {
      this.#addTurn('assistant', 'No tengo carreras anotadas hoy.');
      this.#confirmSpoken('No tengo carreras anotadas hoy.');
      this.#setStatus('Sin carreras hoy.');
      return;
    }
    const bruto = deHoy.reduce((s, r) => s + (Number(r.valor) || 0), 0);
    const comision = Math.round(bruto * 0.1261);
    const neto = bruto - comision;
    const pendientes = readQueue().length;
    const resumen = 'Hoy llevas ' + deHoy.length + (deHoy.length === 1 ? ' carrera' : ' carreras') +
      ', ' + plata(bruto) + ' bruto, ' + plata(neto) + ' después de comisión.' +
      (pendientes ? ' Ojo: ' + pendientes + ' sin anotar en la planilla.' : '');
    this.#addTurn('assistant', resumen);
    this.#confirmSpoken(resumen);
    this.#setStatus('Cuadre del día listo.');
  }

  #toggleMemorize() {
    this.memorize = !this.memorize;
    writeFlag('pancha.memorize', this.memorize);
    this.#updateMemorizeButton();
    this.#refreshPrompt();
    if (this.memorize) {
      this.#setStatus('Memorizando: todo lo que me digas queda en Mi carpeta. Toca de nuevo para parar.');
      vibrate(25);
    } else {
      this.#setStatus('Dejé de memorizar. Lo guardado sigue en Mi carpeta.');
    }
  }

  #updateMemorizeButton() {
    if (!this.el.memorize) return;
    this.el.memorize.classList.toggle('on', this.memorize);
    this.el.memorize.setAttribute('aria-pressed', this.memorize ? 'true' : 'false');
    const lbl = this.el.memorize.querySelector('.lbl');
    if (lbl) lbl.textContent = this.memorize ? 'Memorizando' : 'Memorizar';
  }

  // Confirma en voz alta lo que hizo con la memoria (no gasta llamada al modelo).
  #confirmSpoken(text) {
    const local = this.voiceMode === 'local' && findChileanVoice();
    if (!local && !getApiKey()) return;
    this.#speak(text).catch(() => {});
  }

  #saveMemory(text, kind) {
    const note = addNote(text, kind, this.mode);
    if (note) this.#afterMemoryChange();
    return note;
  }

  // Revisa si el mensaje era una orden de guardar u olvidar. Si lo era, la atiende acá
  // mismo y devuelve true (no gasta cuota). Si no, guarda en modo memorizar y devuelve false.
  #handleUserText(text) {
    const clean = String(text || '').trim();
    if (!clean) return false;
    const previous = this.lastUserText;
    this.lastUserText = clean;

    const modeId = detectMode(clean);
    if (modeId) {
      this.#applyMode(modeId, { announce: true });
      vibrate(20);
      return true;
    }

    if (FORGET_RE.test(clean)) {
      const removed = removeLastNote();
      this.#afterMemoryChange();
      if (removed) {
        this.#addTurn('assistant', 'Listo, borré: "' + removed.text.slice(0, 70) + '".');
        this.#setStatus('Borré el último recuerdo guardado.');
        this.#confirmSpoken('Listo, lo borré.');
      } else {
        this.#addTurn('assistant', 'No tengo nada guardado que borrar.');
        this.#setStatus('No había nada guardado.');
        this.#confirmSpoken('No tengo nada guardado que borrar.');
      }
      vibrate(15);
      return true;
    }

    // --- carreras dictadas ---
    if (this.pendingRide && YES_RE.test(clean)) {
      const ride = this.pendingRide;
      this.pendingRide = null;
      this.#saveRide(ride);
      return true;
    }
    if (this.pendingRide && NO_RE.test(clean)) {
      this.pendingRide = null;
      this.#addTurn('assistant', 'Ya, no la anoto.');
      this.#confirmSpoken('Ya, no la anoto.');
      this.#setStatus('Carrera cancelada.');
      return true;
    }
    if (/^\s*(cierra|cerrar|cierre)\s+(el\s+)?turno/i.test(clean) || /^\s*cuadre\b/i.test(clean)) {
      this.#closeShift();
      return true;
    }
    const carrera = parseRide(clean);
    if (carrera && (carrera.valor || carrera.origen || carrera.destino)) {
      this.pendingRide = carrera;
      const frase = '¿La anoto? ' + describeRide(carrera) + '.';
      this.#addTurn('assistant', frase);
      this.#confirmSpoken(frase);
      this.#setStatus('Dime "sí" y la anoto en la planilla.');
      vibrate(20);
      return true;
    }

    const match = clean.match(MEMORIZE_RE);
    if (match) {
      const rest = clean
        .replace(MEMORIZE_RE, '')
        .replace(/^\s*(de\s+)?(esto|eso|aquello)\b[\s,.:;]*/i, '')
        .trim();
      const payload = rest || previous || '';
      if (!payload) {
        this.#addTurn('assistant', 'Dime qué quieres que guarde y lo anoto.');
        this.#setStatus('No me dijiste qué guardar.');
        this.#confirmSpoken('Dime qué quieres que guarde y lo anoto.');
        return true;
      }
      const kind = looksLikeSpeech(payload) ? 'habla' : 'info';
      this.#saveMemory(payload, kind);
      const frase = kind === 'habla' ? 'Guardado, mi rey. Lo anoté en cómo hablas.' : 'Guardado, mi rey.';
      this.#addTurn('assistant', frase);
      this.#confirmSpoken(frase);
      this.#setStatus('Guardado en Mi carpeta.');
      vibrate(20);
      return true;
    }

    if (this.memorize) {
      this.#saveMemory(clean, looksLikeSpeech(clean) ? 'habla' : 'info');
      this.#setStatus('Guardado en Mi carpeta.');
    }
    return false;
  }

  // La modelo puede pedir guardar u olvidar con marcas al final de su respuesta.
  #applyMemoryMarkers(text) {
    let out = String(text || '');
    let changed = false;
    out = out.replace(/\[\[\s*RECUERDO\s+HABLA\s*:([\s\S]*?)\]\]/gi, (whole, dato) => {
      if (this.#saveMemory(dato, 'habla')) changed = true;
      return '';
    });
    out = out.replace(/\[\[\s*RECUERDO\s*:([\s\S]*?)\]\]/gi, (whole, dato) => {
      if (this.#saveMemory(dato, 'info')) changed = true;
      return '';
    });
    out = out.replace(/\[\[\s*OLVIDA\s*\]\]/gi, () => {
      if (removeLastNote()) changed = true;
      return '';
    });
    if (changed) this.#afterMemoryChange();
    out = out.replace(/\n{3,}/g, '\n\n').trim();
    return { text: out || 'Listo.' };
  }

  async #tomarClaveDeMisCarreras() {
    if (getSyncKey()) return;
    const clave = await claveDeMisCarreras();
    if (!clave) return;
    saveSyncKey(clave);
    if (this.el.mcKeyMsg) {
      this.el.mcKeyMsg.textContent = 'Clave tomada sola de Mis Carreras (termina en ' + keyTail(clave) + ').';
      this.el.mcKeyMsg.className = 'keyMsg ok';
    }
  }

  #openSettings(message = '') {
    this.el.keyInput.value = getApiKey();
    this.el.keyInput.type = 'password';
    this.el.keyShow.textContent = 'Ver';
    this.#keyMessage(message, '');
    this.el.personaInput.value = getCustomPersonality() || DEFAULT_PERSONALITY;
    this.el.personaMsg.textContent = getCustomPersonality() ? 'Tienes una personalidad propia guardada.' : 'Está la personalidad original de Pancha.';
    this.el.personaMsg.className = 'keyMsg';
    this.#renderMemory();
    this.#showTab('key');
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
        this.#keyMessage('Funciona. La conversación, la búsqueda y la voz están listas.', 'ok');
      } else {
        const errorVoz = result.voice ? result.voice.error : null;
        const codigo = errorVoz && (errorVoz.code || errorVoz.status) ? ' (' + [errorVoz.code, errorVoz.status ? 'HTTP ' + errorVoz.status : ''].filter(Boolean).join(' · ') + ')' : '';
        const detail = (errorVoz ? friendlyError(errorVoz) : '') + codigo;
        this.#keyMessage('La conversación funciona, pero la voz no. ' + detail, 'bad');
      }
    } catch (error) {
      this.#keyMessage(friendlyError(error), 'bad');
    } finally {
      this.el.keyTest.disabled = false;
    }
  }

  async #pingConnection() {
    const decir = (text, kind) => {
      if (!this.el.pingMsg) return;
      this.el.pingMsg.textContent = text;
      this.el.pingMsg.className = 'keyMsg' + (kind ? ' ' + kind : '');
    };
    decir('Probando…', '');
    if (this.el.pingBtn) this.el.pingBtn.disabled = true;
    try {
      const r = await this.gemini.ping();
      if (r.kind === 'nokey') {
        decir('Primero guarda la clave de Google AI Studio.', 'bad');
      } else if (r.kind === 'ok') {
        decir('Todo bien: hay internet y Google contestó en ' + r.ms + ' ms. Si la app igual falla, el problema es la clave o la cuota: toca Probar la clave.', 'ok');
      } else if (r.kind === 'key') {
        decir('Hay internet y llegué a Google, pero rechazó la clave (HTTP ' + r.status + '). Revísala en AI Studio.', 'bad');
      } else if (r.kind === 'google-blocked') {
        decir('El equipo SÍ tiene internet (la propia página contestó), pero no llegué a Google. Detalle: ' + (r.detail || 'sin detalle') + '.', 'bad');
      } else if (r.kind === 'intermittent') {
        decir('Hace ' + r.desdeOk + ' segundos Google sí me contestó, así que el internet anda; ahora no llegué. Detalle: ' + (r.detail || 'sin detalle') + '.', 'bad');
      } else if (r.kind === 'offline') {
        decir('El equipo está sin internet ahora mismo: no contestó ni la propia página. Revisa el wifi o los datos.', 'bad');
      } else {
        decir('Hay internet, pero Google contestó HTTP ' + (r.status || '?') + '. ' + (r.detail || ''), 'bad');
      }
    } catch (error) {
      decir('No pude probar la conexión: ' + String((error && error.message) || error).slice(0, 100), 'bad');
    } finally {
      if (this.el.pingBtn) this.el.pingBtn.disabled = false;
    }
  }

  #pintarEstadoBuscador(clave) {
    const guardada = clave === undefined ? getSearchKey() : clave;
    if (guardada) {
      this.#searchKeyMessage('Buscador conectado (termina en ' + keyTail(guardada) + ').', 'ok');
    } else {
      this.#searchKeyMessage('Sin buscador: solo Wikipedia y DuckDuckGo.', '');
    }
  }

  #saveSearchKeyFromSheet() {
    const clave = (this.el.searchKeyInput.value || '');
    saveSearchKey(clave);
    const guardada = getSearchKey();
    this.el.searchKeyInput.value = guardada;
    this.#pintarEstadoBuscador(guardada);
  }

  async #probarBuscador() {
    const clave = getSearchKey();
    if (!clave) {
      this.#searchKeyMessage('Primero pega la clave y aprieta Guardar.', 'bad');
      return;
    }
    this.#searchKeyMessage('Probando el buscador…', '');
    if (this.el.searchKeyTest) this.el.searchKeyTest.disabled = true;
    try {
      const r = await probarBuscador(clave);
      if (r.ok && r.n > 0) {
        this.#searchKeyMessage('El buscador contestó: ' + r.n + ' resultados. Todo bien (clave termina en ' + keyTail(clave) + ').', 'ok');
      } else if (r.ok) {
        this.#searchKeyMessage('El buscador contestó pero sin resultados. Revisa que la clave sea la de serper.dev.', 'bad');
      } else if (r.motivo === 'clave') {
        this.#searchKeyMessage('El buscador rechazó la clave (HTTP ' + r.status + '). Cópiala de nuevo desde serper.dev.', 'bad');
      } else if (r.motivo === 'sin-cupo') {
        this.#searchKeyMessage('El buscador no tiene cupo (HTTP ' + r.status + ').', 'bad');
      } else {
        this.#searchKeyMessage('No llegué al buscador. Revisa la conexión e intenta de nuevo.', 'bad');
      }
    } finally {
      if (this.el.searchKeyTest) this.el.searchKeyTest.disabled = false;
    }
  }

  #searchKeyMessage(text, kind) {
    if (!this.el.searchKeyMsg) return;
    this.el.searchKeyMsg.textContent = text || '';
    this.el.searchKeyMsg.className = 'keyMsg' + (kind ? ' ' + kind : '');
  }

  #keyMessage(text, kind) {
    this.el.keyMsg.textContent = text || '';
    this.el.keyMsg.className = 'keyMsg' + (kind ? ' ' + kind : '');
  }
}

// ---------- ayudantes ----------

function buildLinks(links) {
  const wrap = document.createElement('div');
  wrap.className = 'links';
  for (const link of links) {
    const a = document.createElement('a');
    a.className = 'linkChip';
    a.href = link.url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.textContent = link.title || link.url;
    const arrow = document.createElement('span');
    arrow.className = 'arrow';
    arrow.textContent = '↗';
    a.appendChild(arrow);
    wrap.appendChild(a);
  }
  return wrap;
}

function themeForHour(date = new Date()) {
  const hour = date.getHours();
  return hour >= 20 || hour < 7 ? 'night' : 'day';
}

function greetingFor(config, date = new Date()) {
  const hour = date.getHours();
  const list = hour < 12 ? config.greetings.morning : hour < 20 ? config.greetings.afternoon : config.greetings.evening;
  return list[Math.floor(Math.random() * list.length)];
}

function vibrate(ms) {
  try {
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch (_) { /* sin vibración */ }
}

const YES_RE = /^\s*(s[ií]|dale|ya|claro|correcto|an[oó]tala|anotala|eso|as[ií] es|obvio|de una)(?![a-záéíóúñ])/i;
const NO_RE = /^\s*(no|nop|nada|d[eé]jalo|dejalo|cancela|olv[ií]dala)(?![a-záéíóúñ])/i;

function plata(n) {
  return '$' + Number(n || 0).toLocaleString('es-CL');
}

function fechaCorta() {
  const d = new Date();
  const dos = (n) => String(n).padStart(2, '0');
  return dos(d.getDate()) + '-' + dos(d.getMonth() + 1) + '-' + d.getFullYear();
}

function modePhrase(id) {
  if (id === 'tranquilo') return 'Ya, modo tranquilo. Aquí estoy, sin apuro.';
  if (id === 'choriza') return '¿Choriza? Ya po, agárrate.';
  if (id === 'hiper') return '¡Hiper choriza! ¿Qué quieres hacer ahora?';
  return 'Ya, vuelvo a ser la de siempre.';
}

const MEMORIZE_RE = /^\s*(?:oye\s+|pancha\s+|ya\s+)?(memoriza|memorízame|memorizame|acuérdate|acuerdate|acordate|guarda|guárdame|guardame|guárdalo|guardalo|guárdala|guardala|anota|anótalo|anotalo|apunta|apúntalo|apuntalo)\b[\s,.:;]*(?:de\s+)?(?:esto|eso|aquello)?[\s,.:;]*/i;

const FORGET_RE = /^\s*(?:oye\s+|pancha\s+|ya\s+)?(olvida|olvídalo|olvidalo|olvídalo|borra|bórralo|borralo|bórrala|borrala|elimina)\b(?=[\s\S]*)(?:[\s\S]*\b(esto|eso|aquello|recuerdo|lo último|lo ultimo)\b|[\s,.:;]*(esto|eso)?[\s,.:;]*$)/i;

// ¿Lo que dijo es sobre cómo habla él? Entonces va a "Cómo habla Denni".
function looksLikeSpeech(text) {
  return /\b(se dice|así digo|asi digo|yo digo|digo harto|digo mucho|no digo|hablo así|hablo asi|mi forma de hablar|muletilla|apodo|me dicen|me llaman|chilenismo|palabra|modismo|jerga)\b/i.test(String(text || ''));
}

function readChoice(name, fallback) {
  try {
    const raw = localStorage.getItem(name);
    return raw || fallback;
  } catch (_) {
    return fallback;
  }
}

function writeChoice(name, value) {
  try { localStorage.setItem(name, value); } catch (_) {}
}

function readFlag(name, fallback) {
  try {
    const raw = localStorage.getItem(name);
    if (raw === null) return !!fallback;
    return raw === '1';
  } catch (_) {
    return !!fallback;
  }
}

function writeFlag(name, value) {
  try { localStorage.setItem(name, value ? '1' : '0'); } catch (_) {}
}

function friendlyError(error) {
  const code = String((error && error.code) || '').toUpperCase();
  const status = (error && error.status) || 0;
  if (code === 'NO_KEY') return 'Falta la clave. Toca el engranaje y pégala.';
  const kind = classify(error);
  if (kind === 'key') return 'La clave no sirve o está vencida. Revísala en Configuración.';
  if (kind === 'perm') return 'La clave no tiene permiso para este modelo. Revísala en AI Studio.';
  if (kind === 'quota-day') {
    return 'Se acabó la cuota de hoy de la clave gratuita. Mañana vuelve a funcionar; si no quieres esperar, puedes poner otra clave en Configuración.';
  }
  if (kind === 'quota-minute') return 'Google me pidió esperar un momento. Dale de nuevo en un ratito, ya casi vuelve.';
  if (kind === 'overload') return 'Google está medio caído ahora. Prueba en un rato.';
  if (code === 'NETWORK') {
    return 'No llegué a Google. Prueba de nuevo; si sigue igual, toca Probar la conexión en Configuración y ahí te digo si es el internet del equipo o la red.';
  }
  if (status === 400) return 'No me salió el pedido a Google. Prueba otra vez.';
  return 'Algo salió mal. Prueba otra vez.';
}
