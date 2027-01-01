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
  return /\b(hoy|ahora|ayer|mañana|manana|estos días|estos dias|último|ultimo|última|ultima|precio|cuánto está|cuanto esta|cuánto sale|cuanto sale|a cómo|a como|dólar|dolar|clima|tiempo|temperatura|noticias|resultado|partido|cotización|cotizacion|google|internet|busca en)\b/i.test(String(consulta || ''));
}

// Palabras que no dicen nada para saber si un resultado sirve.
const VACIAS = new Set(['para', 'como', 'cuando', 'donde', 'este', 'esta', 'esto', 'estos', 'estas',
  'esos', 'esas', 'sale', 'cuesta', 'saber', 'quiero', 'quieres', 'puedes', 'tiene', 'tengo', 'tienes',
  'sobre', 'desde', 'entre', 'hola', 'pancha', 'busca', 'buscar', 'buscame', 'averigua', 'dime',
  'cuanto', 'cuanta', 'hoy', 'ahora', 'quien', 'quienes', 'cual', 'cuales', 'porque', 'hacer',
  'mucho', 'poco', 'cosa', 'cosas', 'algo', 'nada', 'otra', 'otro']);

const sinTildes = (texto) => String(texto || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');

export function queryTerms(consulta) {
  return sinTildes(consulta)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !VACIAS.has(w));
}

// ¿El resultado habla de lo que se preguntó? Si no comparte palabras con la
// pregunta, no sirve: mejor no citarlo.
export function relevantes(items, consulta) {
  const terminos = queryTerms(consulta);
  if (!terminos.length) return items;
  const minimo = terminos.length >= 2 ? 2 : 1;
  return items.filter((item) => {
    const texto = sinTildes((item.title || '') + ' ' + (item.snippet || ''));
    const aciertos = terminos.filter((w) => texto.includes(w)).length;
    return aciertos >= minimo;
  });
}

// Prueba del buscador de verdad: una sola consulta y el veredicto.
export async function probarBuscador(clave) {
  const limpia = String(clave || '').trim();
  if (!limpia) return { ok: false, motivo: 'sin-clave' };
  try {
    const items = await buscarSerper('precio del dólar hoy en Chile', limpia);
    return { ok: true, n: items.length };
  } catch (error) {
    return { ok: false, motivo: (error && error.motivo) || 'red', status: (error && error.status) || 0 };
  }
}

/**
 * Busca en las fuentes gratis.
 * @returns {Promise<{items: Array, source: string, reason: string}>}
 * reason: 'ok' (hay datos), 'vacio' (no encontró nada), 'red' (no se pudo conectar)
 */
export async function searchWeb(consulta, { signal = null, searchKey = '' } = {}) {
  const limpio = String(consulta || '').trim();
  if (!limpio) return { items: [], source: '', reason: 'vacio' };

  const clave = String(searchKey || '').trim();
  let items = [];
  let provider = '';
  let reason = '';
  let falloBuscador = '';

  // Con clave, el buscador de verdad va primero: si él pidió buscar, busca en Google.
  if (clave) {
    try {
      items = await buscarSerper(limpio, clave, signal);
      if (items.length) { provider = 'Google (Serper)'; reason = 'ok'; }
      else reason = 'vacio';
    } catch (error) {
      falloBuscador = (error && error.motivo) ? error.motivo : 'red';
    }
  }

  // Sin clave (o si el buscador no dio nada), las fuentes gratis.
  if (!items.length) {
    let falloRed = 0;
    let intentos = 0;
    let gratis = [];
    intentos += 1;
    try { gratis = await buscarWikipedia(limpio, signal); } catch (_) { falloRed += 1; }
    if (gratis.length < 4) {
      intentos += 1;
      try {
        const ddg = await buscarDuckDuckGo(limpio, signal);
        const vistos = new Set(gratis.map((i) => i.url));
        for (const item of ddg) if (!item.url || !vistos.has(item.url)) gratis.push(item);
      } catch (_) { falloRed += 1; }
    }
    gratis = relevantes(gratis.filter((i) => i.snippet), limpio);
    if (gratis.length) {
      items = gratis;
      provider = gratis[0].source;
      reason = 'ok';
    } else if (clave && !falloBuscador) {
      // Las fuentes gratis no trajeron nada que sirva: se busca en Google.
      try {
        const deGoogle = await buscarSerper(limpio, clave, signal);
        if (deGoogle.length) {
          items = deGoogle;
          provider = 'Google (Serper)';
          reason = 'ok';
        } else {
          reason = 'vacio';
        }
      } catch (error) {
        reason = (error && error.motivo) ? error.motivo : 'red';
      }
    } else {
      // Se informa primero el problema del buscador, que es el que él puede arreglar.
      reason = falloBuscador || (falloRed === intentos ? 'red' : 'vacio');
    }
  }

  return { items: items.slice(0, 4), source: provider, reason };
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
