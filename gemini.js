// gemini.js — el motor que habla con la API de Gemini.
// Dos cosas: entender lo que él dice (audio o texto) y generar la voz de la respuesta.

import { buildTools, extractLinks, didSearch } from './search.js';

export class ApiError extends Error {
  constructor(message, { status = 0, code = '', raw = '' } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.raw = raw;
  }
}

const NETWORK_MSG = 'No pude conectarme. Revisa tus datos o el wifi y prueba de nuevo.';

// Esperas antes de reintentar cuando Google dice "muchas consultas" o "estoy con problemas".
const RETRY_WAITS = [2000];

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const timer = setTimeout(resolve, ms);
  if (signal) {
    signal.addEventListener('abort', () => { clearTimeout(timer); reject(new ApiError('Cancelado', { code: 'ABORTED' })); }, { once: true });
  }
});

// ¿Qué tipo de problema es? Sirve para decidir si vale la pena reintentar.
export function classify(error) {
  const status = (error && error.status) || 0;
  const code = String((error && error.code) || '').toUpperCase();
  const text = String((error && (error.raw || error.message)) || '').toLowerCase();

  if (code === 'TIMEOUT') return 'timeout';
  if (code === 'NETWORK') return 'network';
  if (code === 'API_KEY_INVALID' || /api key not valid|api key expired/.test(text)) return 'key';
  if (status === 403 || code === 'PERMISSION_DENIED' || code === 'SERVICE_DISABLED') return 'perm';
  if (status === 429 || code === 'RESOURCE_EXHAUSTED') {
    if (/per ?day|perday|daily|requests per day/.test(text)) return 'quota-day';
    return 'quota-minute';
  }
  if (status === 503 || status === 502 || status === 504 || code === 'UNAVAILABLE') return 'overload';
  if (status === 500) return 'overload';
  if (status === 404) return 'model';
  return 'other';
}

function isWorthRetrying(error) {
  const kind = classify(error);
  return kind === 'quota-minute' || kind === 'overload' || kind === 'network';
}

function isWorthAnotherModel(error) {
  const kind = classify(error);
  return kind === 'model' || kind === 'quota-minute' || kind === 'overload' || kind === 'quota-day' || kind === 'timeout';
}

// El plan gratis de Google da muy poco cupo de voz: 10 pedidos por día y 3 por
// minuto por modelo. Si se agota, hay que dejar de pedir hasta el día siguiente
// en vez de insistir y gastar el poco cupo que queda.
const TTS_QUOTA_HOURS = 8;

export class GeminiClient {
  constructor(config) {
    this.config = config;
    this.apiKey = '';
    this.systemPrompt = config.systemPrompt || '';
    this.baseVoiceStyle = config.voiceStyle || '';
  }

  // La app le pasa el prompt armado (reglas fijas + personalidad + notas).
  // Resume una conversación en pocas palabras, para no perder el hilo al borrar el chat.
  async summarize(lines) {
    if (!this.apiKey) throw new ApiError('Falta la clave de Google AI Studio.', { code: 'NO_KEY' });
    const texto = String(lines || '').trim().slice(0, 6000);
    if (!texto) return '';
    const body = {
      model: this.config.chatModels[0],
      input: 'Resume en 3 o 4 frases cortas lo que se habló, en español de Chile con tuteo y sin voseo. ' +
        'Guarda solo lo que sirva para acordarse después: qué se conversó, qué quedó pendiente y qué datos dio él. ' +
        'Sin saludos, sin opiniones, sin inventar nada.\n\nCONVERSACIÓN:\n' + texto,
      generation_config: { temperature: 0.2 }
    };
    const json = await this.#post('/interactions', body, null, null, 1);
    return extractText(json).trim();
  }

  setVoiceStyle(style) {
    const base = this.baseVoiceStyle || this.config.voiceStyle || 'conversación relajada';
    this.config.voiceStyle = style ? (base + ', ' + style) : base;
  }

  setSystemPrompt(prompt) {
    if (typeof prompt === 'string' && prompt.trim()) this.systemPrompt = prompt;
  }

  setApiKey(key) {
    this.apiKey = (key || '').trim();
  }

  // ---------- conversación ----------

  /**
   * Le manda lo que él dijo (audio en base64 o texto) y devuelve la respuesta escrita.
   * @returns {Promise<{text: string, interactionId: string|null, model: string}>}
   */
  async ask({ audioBase64 = '', text = '', hint = '', previousInteractionId = null, search = true, searchContext = '', signal = null } = {}) {
    if (!this.apiKey) throw new ApiError('Falta la clave de Google AI Studio.', { code: 'NO_KEY' });

    const input = [];
    // Lo que trajo la búsqueda gratis va primero, como datos de apoyo.
    if (searchContext) input.push({ type: 'text', text: String(searchContext) });
    if (audioBase64) {
      input.push({ type: 'text', text: hint || 'Escucha el audio y respóndeme como en una conversación.' });
      input.push({ type: 'audio', data: audioBase64, mime_type: 'audio/wav' });
    } else {
      input.push({ type: 'text', text: text });
    }

    this.degraded = false;
    let lastError = null;
    let switched = false;
    let searchTriedWithout = false;

    for (const model of this.config.chatModels) {
      const body = {
        model: model,
        input: input,
        system_instruction: this.systemPrompt,
        generation_config: { max_output_tokens: 800, thinking_level: 'low' }
      };
      if (search && !searchContext) body.tools = buildTools();
      if (previousInteractionId) body.previous_interaction_id = previousInteractionId;

      try {
        // Si el pedido lleva búsqueda, no se reintenta: gasta cuota y no sirve.
        const json = await this.#post('/interactions', body, signal, null, search ? 0 : null);
        const reply = extractText(json);
        if (!reply) throw new ApiError('La respuesta vino vacía.', { code: 'EMPTY' });
        return this.#result(reply, json, model, switched);
      } catch (error) {
        lastError = error;
        if (error && (error.code === 'ABORTED' || error.name === 'AbortError')) throw error;

        // Si la búsqueda falló (cuota, permiso o modelo sin búsqueda en el plan
        // gratis), se contesta con lo que sabe y sin link, en vez de dejarlo sin respuesta.
        const tipoError = classify(error);
        if (search && !searchTriedWithout && tipoError !== 'network' && tipoError !== 'timeout') {
          searchTriedWithout = true;
          try {
            const noSearchBody = Object.assign({}, body);
            delete noSearchBody.tools;
            // Sin búsqueda, la respuesta tiene que contestar la pregunta: nada de
            // saludar de nuevo ni quedarse en blanco.
            noSearchBody.system_instruction = String(body.system_instruction || '') +
              '\n\n(En este turno no pudiste buscar en Google. Responde la pregunta con lo que sabes, sin volver a saludar ni presentarte. Si no tienes el dato exacto, dilo en una frase corta y ofrece seguir conversando.)';
            const json = await this.#post('/interactions', noSearchBody, signal);
            const reply = extractText(json);
            if (reply) {
              const result = this.#result(reply, json, model, true);
              result.searchSkipped = true;
              // Se guarda por qué no se pudo buscar, para decirlo con la verdad:
              // con la clave gratis la búsqueda en Google no está disponible.
              result.searchReason = tipoError;
              return result;
            }
          } catch (second) {
            lastError = second;
            if (second && (second.code === 'ABORTED' || second.name === 'AbortError')) throw second;
          }
        }

        // Si falló por el hilo de la conversación, un intento más sin historial.
        if (previousInteractionId && classify(error) === 'other') {
          try {
            const retryBody = Object.assign({}, body);
            delete retryBody.previous_interaction_id;
            const json = await this.#post('/interactions', retryBody, signal);
            const reply = extractText(json);
            if (reply) return this.#result(reply, json, model, true);
          } catch (second) {
            lastError = second;
            if (second && (second.code === 'ABORTED' || second.name === 'AbortError')) throw second;
          }
        }

        if (!isWorthAnotherModel(lastError)) break;
        switched = true; // probamos con otro modelo de respaldo
      }
    }

    // Último recurso: la forma antigua de la API.
    if (isWorthAnotherModel(lastError) || (lastError && lastError.code === 'EMPTY')) {
      const legacy = await this.#askLegacy(input, signal);
      if (legacy) return legacy;
    }
    throw lastError || new ApiError('No pude obtener respuesta.', { code: 'UNKNOWN' });
  }

  #result(reply, json, model, switched) {
    return {
      text: trimReply(reply, this.config.maxReplyChars),
      interactionId: json.id || null,
      model: model,
      links: extractLinks(json),
      searched: didSearch(json),
      searchSkipped: false,
      degraded: !!(this.degraded || switched)
    };
  }

  // ---------- voz ----------

  /**
   * Convierte un texto en audio (voz femenina).
   * @returns {Promise<{blob: Blob, model: string}>}
   */
  async speak(text, { signal = null } = {}) {
    if (!this.apiKey) throw new ApiError('Falta la clave de Google AI Studio.', { code: 'NO_KEY' });
    if (this.ttsBlocked) {
      throw new ApiError('La voz de Google se quedó sin cupo por hoy.', { code: 'TTS_QUOTA' });
    }
    this.degraded = false;
    const clean = String(text || '').trim();
    if (!clean) throw new ApiError('No hay texto para leer.', { code: 'EMPTY' });

    let lastError = null;
    // Un intento por modelo: cada modelo tiene su propio cupo diario, así que
    // repartir es bueno, pero insistir con dos formas por modelo lo gasta al doble.
    for (const model of this.config.ttsModels) {
      const body = {
        model: model,
        input: [{
          type: 'user_input',
          content: [{
            type: 'text',
            text: clean,
            annotations: [{ type: 'speech_metadata', style: this.config.voiceStyle || 'conversación relajada' }]
          }]
        }],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ voice: this.config.voice, language: this.config.voiceLanguage }]
        }
      };
      try {
        const json = await this.#post('/interactions', body, signal, this.config.ttsTimeoutMs, 0);
        const audio = extractAudio(json);
        if (audio) {
          this.lastTtsError = null;
          return { blob: audio, model: model };
        }
        lastError = new ApiError('La voz vino vacía.', { code: 'EMPTY' });
      } catch (error) {
        lastError = error;
        this.lastTtsError = { code: error.code || '', status: error.status || 0, message: String(error.message || '').slice(0, 160), at: Date.now() };
        if (this.#noteQuota(error)) throw new ApiError('La voz de Google se quedó sin cupo por hoy.', { code: 'TTS_QUOTA', status: error.status });
        // Si el problema es la forma del pedido (no el modelo ni el cupo), se
        // prueba una vez la forma simple con este mismo modelo.
        if (error.status === 400 || String(error.code).toUpperCase() === 'INVALID_ARGUMENT') {
          try {
            const simple = await this.#post('/interactions', {
              model: model,
              input: clean,
              response_format: { type: 'audio' },
              generation_config: { speech_config: [{ voice: this.config.voice }] }
            }, signal, this.config.ttsTimeoutMs, 0);
            const audio = extractAudio(simple);
            if (audio) {
              this.lastTtsError = null;
              return { blob: audio, model: model };
            }
          } catch (simpleError) {
            lastError = simpleError;
            this.lastTtsError = { code: simpleError.code || '', status: simpleError.status || 0, message: String(simpleError.message || '').slice(0, 160), at: Date.now() };
            if (this.#noteQuota(simpleError)) throw new ApiError('La voz de Google se quedó sin cupo por hoy.', { code: 'TTS_QUOTA', status: simpleError.status });
          }
        }
        if (!isModelProblem(error) && !isQuotaProblem(error)) break;
      }
    }

    const legacy = await this.#speakLegacy(clean, signal);
    if (legacy) return legacy;
    throw lastError || new ApiError('No pude generar la voz.', { code: 'UNKNOWN' });
  }

  // ¿El error es de cupo? Si es diario, se deja de pedir voz por un rato.
  #noteQuota(error) {
    if (!isQuotaProblem(error)) return false;
    const texto = String((error && error.message) || '').toLowerCase();
    const diario = texto.indexOf('per day') !== -1 || texto.indexOf('por día') !== -1 || texto.indexOf('perday') !== -1;
    const hasta = Date.now() + (diario ? TTS_QUOTA_HOURS * 3600 * 1000 : 60 * 1000);
    if (!this.ttsBlockedUntil || hasta > this.ttsBlockedUntil) this.ttsBlockedUntil = hasta;
    return diario;
  }

  get ttsBlocked() {
    return !!(this.ttsBlockedUntil && Date.now() < this.ttsBlockedUntil);
  }

  get ttsBlockedMinutes() {
    if (!this.ttsBlocked) return 0;
    return Math.max(1, Math.round((this.ttsBlockedUntil - Date.now()) / 60000));
  }

  // Para mostrar en Configuración: el último error tal cual lo dijo Google.
  get lastVoiceError() {
    return this.lastTtsError || null;
  }

  // ---------- probar la clave ----------

  // Revisa las dos cosas: que la conversación funcione y que la voz también.
  async testKey() {
    const model = this.config.chatModels[0];
    const json = await this.#post('/interactions', {
      model: model,
      input: 'Responde solo: listo'
    }, null);
    const text = extractText(json);

    let voice = { ok: false, model: null, error: null };
    try {
      const spoken = await this.speak('Hola, te escucho.');
      voice = { ok: true, model: spoken.model, error: null };
    } catch (error) {
      voice = { ok: false, model: null, error: error };
    }
    return { ok: true, model: model, text: text, voice: voice };
  }

  // Prueba de conexión: no gasta cuota, solo pregunta si hay camino hasta Google.
  // Ojo: navigator.onLine miente en Android (dice "sin internet" con datos andando),
  // así que la verdad se saca intentando algo de verdad.
  async ping() {
    const empezar = Date.now();
    const self = await this.#probeSelf();
    const desdeOk = this.lastOkAt ? Math.round((Date.now() - this.lastOkAt) / 1000) : null;
    if (!this.apiKey) {
      return { ok: false, kind: 'nokey', self, ms: Date.now() - empezar, detail: 'falta la clave' };
    }
    let res;
    try {
      res = await fetch(this.config.apiBase + '/models?pageSize=1', {
        headers: { 'x-goog-api-key': this.apiKey }
      });
    } catch (error) {
      const reciente = desdeOk !== null && desdeOk < 180;
      return {
        ok: false,
        kind: self ? 'google-blocked' : (reciente ? 'intermittent' : 'offline'),
        self,
        desdeOk,
        ms: Date.now() - empezar,
        detail: String((error && error.message) || error).slice(0, 120)
      };
    }
    const ms = Date.now() - empezar;
    const raw = await res.text();
    let json = null;
    try { json = JSON.parse(raw); } catch (_) {}
    const err = (json && json.error) || {};
    return {
      ok: res.ok,
      kind: res.ok ? 'ok' : (res.status === 400 || res.status === 403 ? 'key' : 'http'),
      self,
      desdeOk,
      status: res.status,
      code: err.status || '',
      ms,
      detail: String(err.message || '').slice(0, 140)
    };
  }

  // ¿El equipo tiene internet de verdad? Se pide un archivo cualquiera de la
  // propia página: si contesta algo (aunque sea "no existe"), hay conexión.
  async #probeSelf() {
    try {
      const r = await fetch('./__ping?t=' + Date.now(), { cache: 'no-store' });
      return !!r;
    } catch (_) {
      return false;
    }
  }

  // ---------- por dentro ----------

  async #post(path, body, signal, timeoutMs = null, retries = null) {
    const waits = typeof retries === 'number' ? RETRY_WAITS.slice(0, retries) : RETRY_WAITS;
    let lastError = null;
    for (let attempt = 0; attempt <= waits.length; attempt++) {
      try {
        const json = await this.#postOnce(path, body, signal, timeoutMs);
        this.lastOkAt = Date.now(); // para saber que hace un momento sí hubo conexión
        if (attempt > 0) this.degraded = true; // se demoró, pero llegó
        return json;
      } catch (error) {
        lastError = error;
        if (error && error.name === 'AbortError') throw error;
        if (error && error.code === 'ABORTED') throw error;
        if (!isWorthRetrying(error) || attempt === waits.length) throw error;
        await sleep(waits[attempt], signal);
      }
    }
    throw lastError;
  }

  async #postOnce(path, body, signal, timeoutMs = null) {
    let res;
    const controller = new AbortController();
    const limit = timeoutMs || this.config.requestTimeoutMs || 12000;
    const timer = setTimeout(() => controller.abort(), limit);
    if (signal) signal.addEventListener('abort', () => controller.abort(), { once: true });
    try {
      res = await fetch(this.config.apiBase + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify(body),
        signal: controller.signal
      });
    } catch (error) {
      if (signal && signal.aborted) throw error;
      if (error && error.name === 'AbortError') {
        throw new ApiError('El modelo se demoró demasiado.', { code: 'TIMEOUT' });
      }
      throw new ApiError(NETWORK_MSG, { code: 'NETWORK', raw: String(error && error.message) });
    } finally {
      clearTimeout(timer);
    }

    const raw = await res.text();
    let json = null;
    try { json = raw ? JSON.parse(raw) : null; } catch (_) { /* respuesta no JSON */ }
    json = unwrap(json);

    if (!res.ok) {
      const err = (json && json.error) || {};
      const detail = (err.details || []).find((d) => d && d.reason) || {};
      const code = detail.reason || err.status || (json && json.status) || '';
      throw new ApiError(err.message || ('Error ' + res.status), {
        status: res.status,
        code: code,
        raw: raw.slice(0, 600)
      });
    }
    if (json && json.status && json.status !== 'completed' && json.status !== 'incomplete') {
      throw new ApiError('La respuesta quedó a medias.', { code: String(json.status), raw: raw.slice(0, 600) });
    }
    return json || {};
  }

  // Forma antigua (generateContent). Solo se usa si la nueva falla por modelo.
  async #askLegacy(input, signal) {
    const models = ['gemini-2.5-flash'];
    for (const model of models) {
      try {
        const parts = input.map((item) => {
          if (item.type === 'audio') return { inline_data: { mime_type: item.mime_type, data: item.data } };
          return { text: item.text };
        });
        const json = await this.#postLegacy('/models/' + model + ':generateContent', {
          system_instruction: { parts: [{ text: this.systemPrompt }] },
          contents: [{ role: 'user', parts: parts }],
          generationConfig: { maxOutputTokens: 800 }
        }, signal);
        const text = extractTextLegacy(json);
        if (text) return { text: trimReply(text, this.config.maxReplyChars), interactionId: null, model: model + ' (clásico)', links: extractLinksLegacy(json), searched: false };
      } catch (_) { /* sigue con el otro */ }
    }
    return null;
  }

  async #speakLegacy(text, signal) {
    try {
      const json = await this.#postLegacy('/models/gemini-2.5-flash-preview-tts:generateContent', {
        contents: [{ role: 'user', parts: [{ text: text }] }],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: this.config.voice } } }
        }
      }, signal);
      const audio = extractAudioLegacy(json);
      if (audio) return { blob: audio, model: 'gemini-2.5-flash-preview-tts (clásico)' };
    } catch (_) { /* sin voz clásica */ }
    return null;
  }

  async #postLegacy(path, body, signal) {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return await this.#postLegacyOnce(path, body, signal);
      } catch (error) {
        lastError = error;
        if (!isWorthRetrying(error)) throw error;
        await sleep(2000, signal);
      }
    }
    throw lastError;
  }

  async #postLegacyOnce(path, body, signal) {
    let res;
    try {
      res = await fetch(this.config.apiBase + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': this.apiKey },
        body: JSON.stringify(body),
        signal: signal || undefined
      });
    } catch (error) {
      if (error && error.name === 'AbortError') throw error;
      throw new ApiError(NETWORK_MSG, { code: 'NETWORK' });
    }
    const raw = await res.text();
    let json = null;
    try { json = raw ? JSON.parse(raw) : null; } catch (_) {}
    json = unwrap(json);
    if (!res.ok) {
      const err = (json && json.error) || {};
      throw new ApiError(err.message || ('Error ' + res.status), { status: res.status, code: err.status || '', raw: raw.slice(0, 400) });
    }
    return json || {};
  }
}

// ---------- lectura de respuestas ----------

// La API a veces contesta con un arreglo de un solo elemento: nos quedamos con ese.
export function unwrap(json) {
  if (Array.isArray(json)) return json[0] || {};
  return json || {};
}

export function extractText(json) {
  const out = [];
  for (const step of (json && json.steps) || []) {
    for (const block of (step && step.content) || []) {
      if (block && block.type === 'text' && typeof block.text === 'string') out.push(block.text);
    }
  }
  return out.join('\n').trim();
}

export function extractAudio(json) {
  for (const step of (json && json.steps) || []) {
    for (const block of (step && step.content) || []) {
      if (!block || block.type !== 'audio') continue;
      const blob = audioBlockToBlob(block);
      if (blob) return blob;
    }
  }
  return null;
}

function audioBlockToBlob(block) {
  const base64 = block.data || '';
  if (!base64) return null;
  const mime = block.mime_type || 'audio/wav';
  const bytes = base64ToBytes(base64);
  if (mime.indexOf('l16') !== -1 || mime.indexOf('pcm') !== -1) {
    const rate = block.sample_rate || 24000;
    const channels = block.channels || 1;
    return new Blob([wavHeader(bytes.length, rate, channels, 16), bytes], { type: 'audio/wav' });
  }
  return new Blob([bytes], { type: mime });
}

function extractLinksLegacy(json) {
  const links = [];
  const seen = new Set();
  for (const cand of (json && json.candidates) || []) {
    const meta = cand && cand.groundingMetadata;
    for (const chunk of (meta && meta.groundingChunks) || []) {
      const web = chunk && chunk.web;
      if (web && web.uri && !seen.has(web.uri)) {
        seen.add(web.uri);
        links.push({ url: web.uri, title: web.title || '' });
      }
    }
  }
  return links.slice(0, 4);
}

function extractTextLegacy(json) {
  const cands = (json && json.candidates) || [];
  const out = [];
  for (const cand of cands) {
    const parts = (cand && cand.content && cand.content.parts) || [];
    for (const part of parts) if (part && typeof part.text === 'string') out.push(part.text);
  }
  return out.join('\n').trim();
}

function extractAudioLegacy(json) {
  const cands = (json && json.candidates) || [];
  for (const cand of cands) {
    const parts = (cand && cand.content && cand.content.parts) || [];
    for (const part of parts) {
      const inline = part && (part.inlineData || part.inline_data);
      if (!inline || !inline.data) continue;
      const bytes = base64ToBytes(inline.data);
      const mime = inline.mimeType || inline.mime_type || 'audio/wav';
      if (mime.indexOf('l16') !== -1 || mime.indexOf('pcm') !== -1) {
        return new Blob([wavHeader(bytes.length, 24000, 1, 16), bytes], { type: 'audio/wav' });
      }
      return new Blob([bytes], { type: mime });
    }
  }
  return null;
}

// ---------- utilidades ----------

export function base64ToBytes(base64) {
  const bin = atob(base64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

export function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function wavHeader(dataLength, sampleRate, channels, bitsPerSample) {
  const byteRate = sampleRate * channels * (bitsPerSample / 8);
  const blockAlign = channels * (bitsPerSample / 8);
  const buffer = new ArrayBuffer(44);
  const view = new DataView(buffer);
  const write = (offset, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };
  write(0, 'RIFF');
  view.setUint32(4, 36 + dataLength, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  write(36, 'data');
  view.setUint32(40, dataLength, true);
  return new Uint8Array(buffer);
}

function trimReply(text, max) {
  const clean = text.replace(/\s+\n/g, '\n').replace(/[*_#`]+/g, '').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const lastStop = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '), cut.lastIndexOf('! '));
  return (lastStop > max * 0.5 ? cut.slice(0, lastStop + 1) : cut + '…').trim();
}

function isQuotaProblem(error) {
  if (!error) return false;
  if (error.status === 429) return true;
  const code = String(error.code || '').toUpperCase();
  if (code.indexOf('RESOURCE_EXHAUSTED') !== -1 || code.indexOf('QUOTA') !== -1) return true;
  const msg = String(error.message || '').toLowerCase();
  return msg.indexOf('quota') !== -1 || msg.indexOf('rate limit') !== -1;
}

function isModelProblem(error) {
  if (!error) return false;
  if (error.status === 404) return true;
  const code = String(error.code || '').toUpperCase();
  if (code === 'NOT_FOUND' || code === 'INVALID_ARGUMENT' || code === 'FAILED_PRECONDITION') return true;
  const msg = String(error.message || '').toLowerCase();
  return msg.indexOf('not found') !== -1 || msg.indexOf('not supported') !== -1 ||
    msg.indexOf('unknown name') !== -1 || msg.indexOf('invalid json payload') !== -1 ||
    msg.indexOf('is not available') !== -1;
}
