// mckey.js — toma sola la clave de Mis Carreras que ya está guardada en este
// mismo teléfono. Las dos apps viven en el mismo sitio (dennito25.github.io),
// así que comparten el almacenamiento: no hay que pedirle la clave a nadie.

const DB_NAME = 'mis-carreras';
const DB_VERSION = 1;

function abrirBase() {
  return new Promise((resolve, reject) => {
    let req;
    try {
      req = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }
    req.onupgradeneeded = () => {
      // Si Mis Carreras todavía no existe, no se crea nada: se cierra y se avisa.
      try { req.transaction.abort(); } catch (_) {}
      reject(new Error('Mis Carreras no está instalada en este teléfono.'));
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('No pude abrir Mis Carreras.'));
  });
}

// Devuelve la clave de sincronización de Mis Carreras, o '' si no la encuentra.
export async function claveDeMisCarreras() {
  let db = null;
  try {
    db = await abrirBase();
    const ajustes = await new Promise((resolve, reject) => {
      const tx = db.transaction('ajustes', 'readonly');
      const req = tx.objectStore('ajustes').get('todo');
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
    const clave = ajustes && ajustes.clave ? String(ajustes.clave).trim() : '';
    return clave;
  } catch (_) {
    return '';
  } finally {
    try { if (db) db.close(); } catch (_) {}
  }
}

// Si pega el link completo de configuración, se saca la clave de ahí.
export function claveDesdeLink(valor) {
  const texto = String(valor || '');
  const m = texto.match(/setup=([^&\s]+)/);
  if (!m) return '';
  try { return decodeURIComponent(m[1]).trim(); } catch (_) { return m[1].trim(); }
}
