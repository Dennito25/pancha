// search.js — búsqueda en Google (grounding de Gemini) y manejo de los links que devuelve.
// La búsqueda la decide el modelo: si la pregunta necesita un dato actual, busca sola.

export const SEARCH_TOOL = { type: 'google_search' };

export function buildTools() {
  return [SEARCH_TOOL];
}

// ¿Él está pidiendo buscar? Solo ahí se usa la búsqueda (gasta cuota).
export function looksLikeSearchRequest(text, pattern) {
  const clean = String(text || '').trim();
  if (!clean) return false;
  const regex = pattern || /\b(busca|b[uú]scame|averigua|aver[ií]gua|d[oó]nde queda|cu[aá]nto sale|cu[aá]nto cuesta|el tel[eé]fono|la direcci[oó]n|el horario|precio de)\b/i;
  return regex.test(clean);
}

// ¿El modelo buscó de verdad? (aparece un paso google_search_call)
export function didSearch(json) {
  for (const step of (json && json.steps) || []) {
    if (step && (step.type === 'google_search_call' || step.type === 'google_search_result')) return true;
  }
  return false;
}

// Saca los links citados: primero las anotaciones y, si no hay, los que vengan en el texto.
export function extractLinks(json) {
  const links = [];
  const seen = new Set();
  const textParts = [];

  const add = (url, title) => {
    if (!url || typeof url !== 'string') return;
    const clean = url.trim();
    if (!/^https?:\/\//i.test(clean) || seen.has(clean)) return;
    seen.add(clean);
    links.push({ url: clean, title: (title || '').trim() || labelFor(clean) });
  };

  for (const step of (json && json.steps) || []) {
    for (const block of (step && step.content) || []) {
      if (!block) continue;
      if (typeof block.text === 'string') textParts.push(block.text);
      for (const annotation of block.annotations || []) {
        if (annotation && annotation.url) add(annotation.url, annotation.title);
      }
    }
  }

  const fullText = textParts.join('\n');
  const inText = fullText.match(/https?:\/\/[^\s)\]"'<>]+/g) || [];
  for (const url of inText) add(url.replace(/[.,;:]+$/, ''), '');

  return links.slice(0, 4);
}

// Para leer en voz alta: sin links ni markdown.
export function stripLinks(text) {
  return String(text || '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[（(]\s*[)）]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

// Nombre corto y legible del sitio, para el botón del link.
export function labelFor(url) {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '');
    return host;
  } catch (_) {
    return 'link';
  }
}
