// memory.js — la carpeta de información de la asistente, guardada en el teléfono.
// Por ahora guarda lo que él escribe; la memoria automática viene en la etapa siguiente.

const STORAGE = 'pancha.memory';
const MAX_ITEMS = 200;

export function listNotes() {
  try {
    const raw = localStorage.getItem(STORAGE);
    const data = raw ? JSON.parse(raw) : [];
    return Array.isArray(data) ? data.filter((item) => item && typeof item.text === 'string') : [];
  } catch (_) {
    return [];
  }
}

function persist(items) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(items.slice(-MAX_ITEMS)));
    return true;
  } catch (_) {
    return false;
  }
}

export function addNote(text, kind = 'nota') {
  const clean = String(text || '').trim();
  if (!clean) return null;
  const items = listNotes();
  const note = { id: 'n' + Date.now() + Math.floor(Math.random() * 1000), text: clean.slice(0, 1000), kind: kind, at: Date.now() };
  items.push(note);
  persist(items);
  return note;
}

export function removeNote(id) {
  const items = listNotes().filter((item) => item.id !== id);
  persist(items);
  return items;
}

export function clearNotes() {
  try { localStorage.removeItem(STORAGE); } catch (_) {}
  return [];
}

export function noteCount() {
  return listNotes().length;
}
