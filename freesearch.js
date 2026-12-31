// freesearch.js — búsqueda gratis, sin clave de Google ni facturación.
// Dos fuentes públicas: Wikipedia en español y la respuesta directa de DuckDuckGo.
// Devuelve datos con su fuente y su link, para que la app diga de dónde salió.

const WIKI = 'https://es.wikipedia.org/w/api.php';
const DDG = 'https://api.duckduckgo.com/';
const SERPER = 'https://google.serper.dev/search';
const TIMEOUT_MS = 8000;

const conTiempo = async (url, signal) => {
  const control = new AbortController();
  const timer = setTimeout(() => control.abort(), TIMEOUT_MS);
  if (signal) signal.addEventListener('abort', () => control.abort(), { once: true });
  try {
    return await fetch(url, { signal: control.signal, headers: { Accept: 'application/json' } });
  } finally {
    clearTimeout(timer);
  }
};

const recortar = (texto, max) => {
  const limpio = String(texto || '').replace(/\s+/g, ' ').trim();
  if (limpio.length <= max) return limpio;
  const corte = limpio.slice(0, max);
  const punto = corte.lastIndexOf('. ');
  return (punto > max * 0.5 ? corte.slice(0, punto + 1) : corte + '…').trim();
};

async function buscarWikipedia(consulta, signal) {
  const url = WIKI + '?action=query&format=json&origin=*&generator=search' +
    '&gsrsearch=' + encodeURIComponent(consulta) +
    '&gsrlimit=3&prop=extracts&exintro=1&explaintext=1&exsentences=3';
  const res = await conTiempo(url, signal);
  if (!res.ok) return [];
  const json = await res.json();
  const paginas = Object.values((json && json.query && json.query.pages) || {});
  return paginas
    .filter((p) => p && p.title && p.extract)
    .map((p) => ({
      title: p.title,
      snippet: recortar(p.extract, 420),
      url: 'https://es.wikipedia.org/wiki/' + encodeURIComponent(String(p.title).replace(/ /g, '_')),
      source: 'Wikipedia'
    }));
}

async function buscarDuckDuckGo(consulta, signal) {
  const url = DDG + '?q=' + encodeURIComponent(consulta) + '&format=json&no_html=1&skip_disambig=1';
  const res = await conTiempo(url, signal);
  if (!res.ok) return [];
  const json = await res.json();
  const items = [];
  const resumen = recortar(json && json.AbstractText, 420);
  if (resumen) {
    items.push({
      title: (json && json.Heading) || 'DuckDuckGo',
      snippet: resumen,
      url: (json && json.AbstractURL) || '',
      source: 'DuckDuckGo'
    });
  }
  const relacionados = Array.isArray(json && json.RelatedTopics) ? json.RelatedTopics : [];
  for (const tema of relacionados) {
    const plano = tema && tema.Text ? tema : (tema && Array.isArray(tema.Topics) ? tema.Topics[0] : null);
    if (plano && plano.Text) {
      items.push({
        title: plano.Name || 'DuckDuckGo',
        snippet: recortar(plano.Text, 300),
        url: plano.FirstURL || '',
        source: 'DuckDuckGo'
      });
    }
    if (items.length >= 3) break;
  }
  return items;
}

// Buscador de verdad (Serper: resultados de Google). Es opcional: solo se usa
// si hay clave guardada. Devuelve resultados con su link, o el motivo del fallo.
async function buscarSerper(consulta, clave, signal) {
  const res = await fetch(SERPER, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-API-KEY': clave },
    body: JSON.stringify({ q: consulta, num: 5, gl: 'cl', hl: 'es' }),
    signal: signal || undefined
  });
  if (!res.ok) {
    const motivo = res.status === 401 || res.status === 403 ? 'clave'
      : (res.status === 429 || res.status === 402 ? 'sin-cupo' : 'error');
    const error = new Error('Buscador: HTTP ' + res.status);
    error.motivo = motivo;
    error.status = res.status;
    throw error;
  }
  const json = await res.json();
  const items = [];
  const respuesta = json && json.answerBox;
  if (respuesta && (respuesta.answer || respuesta.snippet)) {
    items.push({
      title: respuesta.title || 'Respuesta de Google',
      snippet: recortar(respuesta.answer || respuesta.snippet, 300),
      url: respuesta.link || '',
      source: 'Google (Serper)'
    });
  }
  const conocimiento = json && json.knowledgeGraph;
  if (conocimiento && conocimiento.description) {
    items.push({
      title: conocimiento.title || 'Google',
      snippet: recortar(conocimiento.description, 320),
      url: conocimiento.descriptionLink || conocimiento.website || '',
      source: 'Google (Serper)'
    });
  }
  for (const r of (json && json.organic) || []) {
    if (!r || !r.link) continue;
    items.push({
      title: r.title || 'Resultado',
      snippet: recortar(r.snippet || '', 320),
      url: r.link,
      source: 'Google (Serper)'
    });
    if (items.length >= 4) break;
  }
  return items.filter((i) => i.snippet);
}

// ¿La pregunta pide un dato que cambia con los días? Ahí conviene el buscador de verdad.
export function needsFreshResults(consulta) {
  return /\b(hoy|ahora|ayer|mañana|manana|estos días|estos dias|último|ultimo|última|ultima|precio|cuánto está|cuanto esta|cuánto sale|cuanto sale|a cómo|a como|dólar|dolar|clima|tiempo|temperatura|noticias|resultado|partido|cotización|cotizacion)\b/i.test(String(consulta || ''));
}

/**
 * Busca en las fuentes gratis.
 * @returns {Promise<{items: Array, source: string, reason: string}>}
 * reason: 'ok' (hay datos), 'vacio' (no encontró nada), 'red' (no se pudo conectar)
 */
export async function searchWeb(consulta, { signal = null, searchKey = '' } = {}) {
  const limpio = String(consulta || '').trim();
  if (!limpio) return { items: [], source: '', reason: 'vacio' };

  let items = [];
  let falloRed = 0;
  let intentos = 0;

  intentos += 1;
  try { items = await buscarWikipedia(limpio, signal); } catch (_) { falloRed += 1; }

  // DuckDuckGo también aporta cuando Wikipedia trae pocos datos: entre las dos
  // fuentes se juntan hasta cuatro datos con su link.
  if (items.length < 4) {
    intentos += 1;
    try {
      const ddg = await buscarDuckDuckGo(limpio, signal);
      const vistos = new Set(items.map((i) => i.url));
      for (const item of ddg) if (!item.url || !vistos.has(item.url)) items.push(item);
    } catch (_) { falloRed += 1; }
  }

  items = items.filter((i) => i.snippet).slice(0, 4);
  let reason = items.length ? 'ok' : (falloRed === intentos ? 'red' : 'vacio');
  let provider = items.length ? items[0].source : '';

  // Buscador de verdad: solo si hay clave y (no encontraron nada o el dato es del día).
  const clave = String(searchKey || '').trim();
  if (clave && (!items.length || needsFreshResults(limpio))) {
    try {
      const deGoogle = await buscarSerper(limpio, clave, signal);
      if (deGoogle.length) {
        const vistos = new Set(deGoogle.map((i) => i.url));
        items = deGoogle.concat(items.filter((i) => !i.url || !vistos.has(i.url))).slice(0, 4);
        provider = 'Google (Serper)';
        reason = 'ok';
      }
    } catch (error) {
      // Si el buscador falla, queda lo que haya de las fuentes gratis.
      if (!items.length) {
        reason = (error && error.motivo) ? error.motivo : 'red';
        provider = '';
      }
    }
  }

  return { items, source: provider, reason };
}

// Texto que se le pasa al modelo con lo encontrado, bien marcado y con la fuente.
export function contextBlock(consulta, items) {
  if (!items || !items.length) return '';
  const lineas = items.map((item, i) => {
    const fuente = item.source + (item.title ? ' — ' + item.title : '');
    return (i + 1) + ') [' + fuente + '] ' + item.snippet + (item.url ? ' (' + item.url + ')' : '');
  });
  return 'DATOS ENCONTRADOS EN UNA BÚSQUEDA PÚBLICA para la pregunta "' + consulta + '":\n' +
    lineas.join('\n') +
    '\nUsa estos datos para responder. Di de dónde salió el dato, por ejemplo "según Wikipedia". ' +
    'No inventes cifras ni fechas que no estén aquí.';
}
