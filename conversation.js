// conversation.js — la conversación. Se guarda en el teléfono para seguir donde quedó.

const STORAGE = 'pancha.turns';
const MAX_TURNS = 40;

export class Conversation {
  constructor() {
    this.turns = [];
    this.interactionId = null;
  }

  add(role, text, extra = {}) {
    const turn = Object.assign({ role: role, text: text, at: Date.now() }, extra);
    this.turns.push(turn);
    if (this.turns.length > MAX_TURNS) this.turns = this.turns.slice(-MAX_TURNS);
    this.save();
    return turn;
  }

  get isEmpty() {
    return this.turns.length === 0;
  }

  get lastAssistant() {
    for (let i = this.turns.length - 1; i >= 0; i--) {
      if (this.turns[i].role === 'assistant') return this.turns[i];
    }
    return null;
  }

  save() {
    try {
      localStorage.setItem(STORAGE, JSON.stringify({ turns: this.turns, interactionId: this.interactionId }));
    } catch (_) { /* sin espacio o sin permiso: la app sigue igual */ }
  }

  load() {
    try {
      const raw = localStorage.getItem(STORAGE);
      if (!raw) return false;
      const data = JSON.parse(raw);
      if (!data || !Array.isArray(data.turns)) return false;
      this.turns = data.turns.filter((t) => t && typeof t.text === 'string').slice(-MAX_TURNS);
      this.interactionId = data.interactionId || null;
      return this.turns.length > 0;
    } catch (_) {
      return false;
    }
  }

  clear() {
    this.turns = [];
    this.interactionId = null;
    try { localStorage.removeItem(STORAGE); } catch (_) {}
  }
}
