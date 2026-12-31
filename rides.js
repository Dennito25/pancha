// rides.js — las carreras que Denni dicta. Se anotan en la misma planilla de Mis Carreras
// (mismo Apps Script, misma clave). Si no hay clave o no hay señal, quedan en cola acá.

const ENDPOINT = 'https://script.google.com/macros/s/AKfycbxs4Q-rraqPx_G_HdsYI1MPg6rfpPdkqJzl_al4vsPMP1vI11817yXdJ_adQVEvEQAH/exec';
const KEY = 'pancha.mcKey';
const QUEUE = 'pancha.ridesQueue';

const UNIDADES = { cero: 0, un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9 };
const DIEZ = { diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, dieciséis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19 };
const DECENAS = { veinte: 20, treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90 };
const CIENTOS = { cien: 100, ciento: 100, doscientos: 200, doscientas: 200, trescientos: 300, trescientas: 300, cuatrocientos: 400, cuatrocientas: 400, quinientos: 500, quinientas: 500, seiscientos: 600, seiscientas: 600, setecientos: 700, setecientas: 700, ochocientos: 800, ochocientas: 800, novecientos: 900, novecientas: 900 };

export function getSyncKey() {
  try { return (localStorage.getItem(KEY) || '').trim(); } catch (_) { return ''; }
}

export function saveSyncKey(clave) {
  try {
    const limpio = String(clave || '').trim();
    if (limpio) localStorage.setItem(KEY, limpio);
    else localStorage.removeItem(KEY);
    return true;
  } catch (_) {
    return false;
  }
}

// "3.500", "3500", "3,500", "tres mil quinientos" -> 3500
export function parseMonto(texto) {
  const limpio = String(texto || '').toLowerCase();
  const conDigitos = limpio.match(/(?:\$|\b)(\d{1,3}(?:[.,]\d{3})+|\d{3,6})(?:\b|$)/);
  if (conDigitos) {
    const n = Number(conDigitos[1].replace(/[.,]/g, ''));
    if (n > 0) return n;
  }
  const palabras = limpio.replace(/[^a-záéíóúñ\s]/g, ' ').split(/\s+/).filter(Boolean);
  let total = 0;
  let actual = 0;
  for (const p of palabras) {
    if (UNIDADES[p] !== undefined) actual += UNIDADES[p];
    else if (DIEZ[p] !== undefined) actual += DIEZ[p];
    else if (DECENAS[p] !== undefined) actual += DECENAS[p];
    else if (CIENTOS[p] !== undefined) actual += CIENTOS[p];
    else if (p === 'mil') { actual = (actual || 1) * 1000; total += actual; actual = 0; }
  }
  total += actual;
  return total > 0 ? total : 0;
}

// "carrera, 3.500, la 11 a la U" -> { valor, origen, destino }
const PALABRAS_NUM = new Set([...Object.keys(UNIDADES), ...Object.keys(DIEZ), ...Object.keys(DECENAS), ...Object.keys(CIENTOS), 'mil']);

export function parseRide(texto) {
  const original = String(texto || '').trim();
  if (!/carrera/i.test(original)) return null;

  // 1. lo que viene después de la palabra "carrera", sin la orden
  let resto = original
    .replace(/^.*?\bcarrera\b/i, '')
    .replace(/^\s*(de|por|an[oó]tame|anota|apunta|nueva|una)?\s*/i, '')
    .replace(/^[,\s]+/, '')
    .trim();

  // 2. sacar el monto del texto y guardarlo
  const valor = parseMonto(resto) || parseMonto(original);
  const conDigitos = resto.match(/\$?\s*(\d{1,3}(?:[.,]\d{3})+|\d{3,6})/);
  if (conDigitos) {
    resto = resto.replace(conDigitos[0], ' ');
  } else if (valor) {
    resto = resto.split(/\s+/).filter((p) => {
      const limpio = p.replace(/[^a-záéíóúñ]/g, '');
      return !PALABRAS_NUM.has(limpio);
    }).join(' ');
  }

  // 3. separar origen y destino por "a / hasta / hacia / para"
  resto = resto.replace(/\s+/g, ' ').replace(/^[,\s]+|[,\s]+$/g, '').trim();
  let origen = '';
  let destino = '';
  const tramo = resto.match(/^(.*?)\s+(?:a|hasta|hacia|para)\s+(.*)$/i);
  if (tramo) {
    origen = tramo[1].trim();
    destino = tramo[2].trim();
  } else if (resto) {
    destino = resto;
  }

  const limpiar = (t) => t
    .replace(/^\s*(de|desde|que va|voy|iba)\s+/i, '')
    .replace(/\s+/g, ' ')
    .replace(/^[,\s]+|[,\s]+$/g, '')
    .trim()
    .slice(0, 60);

  origen = limpiar(origen);
  destino = limpiar(destino);

  if (!valor && !origen && !destino) return null;
  return { valor: valor || 0, origen, destino, texto: original };
}

export function describeRide(r) {
  const partes = [];
  if (r.valor) partes.push('$' + Number(r.valor).toLocaleString('es-CL'));
  if (r.origen) partes.push('de ' + r.origen);
  if (r.destino) partes.push('a ' + r.destino);
  return partes.join(' ') || 'carrera sin datos';
}

function dos(n) { return String(n).padStart(2, '0'); }

export function ridePayload(r, ahora = new Date()) {
  return {
    id: 'pancha-' + ahora.getTime(),
    fecha: dos(ahora.getDate()) + '-' + dos(ahora.getMonth() + 1) + '-' + ahora.getFullYear(),
    hora: dos(ahora.getHours()) + ':' + dos(ahora.getMinutes()),
    origen: r.origen || '',
    destino: r.destino || '',
    pasajero: '',
    valor: Number(r.valor) || 0,
    km: undefined,
    estrellas: '',
    comentario: 'dictada a Pancha' + (r.texto ? ': ' + r.texto.slice(0, 120) : '')
  };
}

export function readQueue() {
  try {
    const raw = localStorage.getItem(QUEUE);
    const data = raw ? JSON.parse(raw) : [];
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

function writeQueue(items) {
  try { localStorage.setItem(QUEUE, JSON.stringify(items.slice(-100))); } catch (_) {}
}

export function enqueue(ride) {
  const items = readQueue();
  items.push(ride);
  writeQueue(items);
  return items.length;
}

export function clearQueue() {
  writeQueue([]);
}

// Manda una carrera a la planilla. Sin clave devuelve { ok:false, sinClave:true }.
export async function sendRide(ride) {
  const clave = getSyncKey();
  if (!clave) return { ok: false, sinClave: true };
  const cuerpo = JSON.stringify({ clave: clave, accion: 'alta', carrera: ride });
  try {
    const res = await fetch(ENDPOINT + '?clave=' + encodeURIComponent(clave), {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: cuerpo
    });
    const texto = await res.text();
    let data = null;
    try { data = JSON.parse(texto); } catch (_) {}
    if (data && data.ok === false) return { ok: false, error: data.error || 'la planilla dijo que no' };
    return { ok: true, respuesta: data };
  } catch (error) {
    return { ok: false, error: 'sin señal' };
  }
}
