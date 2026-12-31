// conversation.js — la conversación de ahora. Etapa 1: vive mientras la app está abierta.

export class Conversation {
  constructor() {
    this.turns = [];
    this.interactionId = null;
  }

  add(role, text) {
    const turn = { role: role, text: text, at: Date.now() };
    this.turns.push(turn);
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

  clear() {
    this.turns = [];
    this.interactionId = null;
  }
}
