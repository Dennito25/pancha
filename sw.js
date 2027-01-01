// sw.js — mantiene la app al día y la deja funcionar sin señal.
// Regla de oro: los archivos de la app se piden PRIMERO a la red, así una versión
// nueva entra en la primera apertura. Lo guardado queda solo para cuando no hay señal.
// Las llamadas a Google no se tocan.

const CACHE = 'pancha-v36';
const FILES = [
  './',
  './index.html',
  './styles.css',
  './config.js',
  './gemini.js',
  './recorder.js',
  './player.js',
  './conversation.js',
  './search.js',
  './freesearch.js',
  './mckey.js',
  './speech.js',
  './voice.js',
  './modes.js',
  './rides.js',
  './personality.js',
  './memory.js',
  './settings.js',
  './ui.js',
  './app.js',
  './manifest.webmanifest',
  './icon-192.png',
  './icon-512.png'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    const viejas = keys.filter((key) => key !== CACHE);
    await Promise.all(viejas.map((key) => caches.delete(key)));
    await self.clients.claim();

    // Si venimos de una versión anterior, recargamos una vez la página abierta:
    // así la versión nueva entra en la primera apertura y no en la segunda.
    if (viejas.length) {
      const abiertas = await self.clients.matchAll({ type: 'window' });
      for (const client of abiertas) {
        try { client.navigate(client.url); } catch (_) {}
      }
    }
  })());
});

const SHELL = /\.(?:html|js|css|webmanifest|json)$/i;

async function redPrimero(request) {
  const cache = await caches.open(CACHE);
  let timer = null;
  try {
    const controller = new AbortController();
    timer = setTimeout(() => controller.abort(), 7000);
    const response = await fetch(request, { cache: 'no-store', signal: controller.signal });
    if (timer) clearTimeout(timer);
    if (response && response.ok) cache.put(request, response.clone());
    return response;
  } catch (error) {
    if (timer) clearTimeout(timer);
    const guardado = await cache.match(request, { ignoreSearch: true });
    if (guardado) return guardado;
    if (request.mode === 'navigate') {
      const shell = await cache.match('./index.html', { ignoreSearch: true });
      if (shell) return shell;
    }
    throw error;
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // la API de Google pasa derecho

  if (request.mode === 'navigate' || SHELL.test(url.pathname)) {
    event.respondWith(redPrimero(request));
    return;
  }

  event.respondWith(
    caches.match(request, { ignoreSearch: true }).then((hit) => hit || fetch(request))
  );
});
