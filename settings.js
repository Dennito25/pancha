// settings.js — guarda la clave y el modo día/noche en el teléfono (localStorage).

export const KEY_NAME = 'pancha.apiKey';
export const THEME_NAME = 'pancha.theme';
export const SEARCH_KEY_NAME = 'pancha.searchKey';

// Limpia lo que llega al pegar: espacios, saltos de línea, comillas y el
// "Bearer " que algunos paneles copian sin querer.
export function limpiarClave(valor) {
  return String(valor || '')
    .replace(/[\u200b\u00a0]/g, ' ')
    .replace(/^\s*bearer\s+/i, '')
    .replace(/[\r\n\t]+/g, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
}

function read(name) {
  try { return localStorage.getItem(name) || ''; } catch (_) { return ''; }
}

function write(name, value) {
  try { localStorage.setItem(name, value); return true; } catch (_) { return false; }
}

export function getApiKey() {
  return limpiarClave(read(KEY_NAME));
}

export function saveApiKey(key) {
  return write(KEY_NAME, limpiarClave(key));
}

export function clearApiKey() {
  try { localStorage.removeItem(KEY_NAME); } catch (_) {}
}

// Clave del buscador (Serper). Es opcional: sin ella la app busca solo en
// Wikipedia y DuckDuckGo.
export function getSearchKey() {
  return limpiarClave(read(SEARCH_KEY_NAME));
}

export function saveSearchKey(key) {
  return write(SEARCH_KEY_NAME, limpiarClave(key));
}

// Muestra solo el final de la clave, para saber cuál quedó guardada sin exponerla.
export function keyTail(key) {
  const limpia = limpiarClave(key);
  if (!limpia) return '';
  return limpia.length <= 4 ? '****' : '…' + limpia.slice(-4);
}

export function clearSearchKey() {
  try { localStorage.removeItem(SEARCH_KEY_NAME); } catch (_) {}
}

export function getTheme() {
  return read(THEME_NAME);
}

export function setTheme(theme) {
  write(THEME_NAME, theme);
}

export function applyTheme(theme) {
  const chosen = theme || (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'night' : 'day');
  document.documentElement.setAttribute('data-theme', chosen);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', chosen === 'night' ? '#101418' : '#f6f2ea');
  return chosen;
}
