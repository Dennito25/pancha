// memory.js — los recuerdos de Pancha, guardados en el teléfono.
// Dos tipos: "info" (datos, nombres, direcciones) y "habla" (cómo habla Denni).

const STORAGE = 'pancha.memory';
const MAX_ITEMS = 200;
const MAX_CHARS_ITEM = 1000;

export const KINDS = ['info', 'habla'];

export function kindLabel(kind) {
  return kind === 'habla' ? 'Cómo habla Denni' : 'Información';
}

function normalizeKind(kind) {
  return kind === 'habla' ? 'habla' : 'info';
}

export function listNotes() {
  try {
    const raw = localStorage.getItem(STORAGE);
    const data = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(data)) return [];
    return data
      .filter((item) => item && typeof item.text === 'string' && item.text.trim())
      .map((item) => ({
        id: String(item.id || 'n' + (item.at || 0)),
        text: String(item.text).slice(0, MAX_CHARS_ITEM),
        kind: normalizeKind(item.kind),
        // El modo en que se guardó. Sin modo = sirve en todos (los recuerdos viejos).
        mode: item.mode ? String(item.mode) : '',
        at: Number(item.at) || Date.now()
      }));
  } catch (_) {
    return [];
  }
}

export function listByKind(kind) {
  const wanted = normalizeKind(kind);
  return listNotes().filter((item) => item.kind === wanted);
}

function persist(items) {
  try {
    localStorage.setItem(STORAGE, JSON.stringify(items.slice(-MAX_ITEMS)));
    return true;
  } catch (_) {
    return false;
  }
}

export function addNote(text, kind = 'info', mode = '') {
  const clean = String(text || '').trim().replace(/\s+/g, ' ').slice(0, MAX_CHARS_ITEM);
  if (!clean) return null;
  const wanted = normalizeKind(kind);
  const items = listNotes();
  const repeated = items.find((item) => item.text.toLowerCase() === clean.toLowerCase());
  if (repeated) {
    if (repeated.kind === wanted && repeated.mode === (mode || '')) return repeated;
    repeated.kind = wanted;
    repeated.mode = mode ? String(mode) : '';
    persist(items);
    return repeated;
  }
  const note = { id: 'n' + Date.now() + Math.floor(Math.random() * 1000), text: clean, kind: wanted, mode: mode ? String(mode) : '', at: Date.now() };
  items.push(note);
  persist(items);
  return note;
}

export function moveNote(id, kind) {
  const items = listNotes();
  const found = items.find((item) => item.id === id);
  if (!found) return null;
  found.kind = normalizeKind(kind);
  persist(items);
  return found;
}

export function removeNote(id) {
  const items = listNotes().filter((item) => item.id !== id);
  persist(items);
  return items;
}

export function lastNote() {
  const items = listNotes();
  return items.length ? items[items.length - 1] : null;
}

export function removeLastNote() {
  const last = lastNote();
  if (!last) return null;
  removeNote(last.id);
  return last;
}

export function clearNotes(kind) {
  if (!kind) {
    try { localStorage.removeItem(STORAGE); } catch (_) {}
    return [];
  }
  const wanted = normalizeKind(kind);
  const rest = listNotes().filter((item) => item.kind !== wanted);
  persist(rest);
  return rest;
}

export function noteCount(kind) {
  return kind ? listByKind(kind).length : listNotes().length;
}

export function totalChars() {
  return listNotes().reduce((sum, item) => sum + item.text.length, 0);
}

// Cambia el modo de un recuerdo (para arreglarlo si cayó en el modo equivocado).
export function setNoteMode(id, mode) {
  const items = listNotes();
  const found = items.find((item) => item.id === id);
  if (!found) return null;
  found.mode = mode ? String(mode) : '';
  persist(items);
  return found;
}

// Los recuerdos que Pancha usa en un modo: los de ese modo y los que son de todos.
export function listForMode(mode, kind) {
  const wanted = kind ? normalizeKind(kind) : '';
  return listNotes().filter((item) => (!wanted || item.kind === wanted) && (!item.mode || item.mode === mode));
}
