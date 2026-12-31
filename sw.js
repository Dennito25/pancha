// sw.js — guarda la app en el teléfono para que abra rápido y sin señal.
// Solo guarda los archivos de la app; las llamadas a Google no se tocan.

const CACHE = 'pancha-v17';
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
  './speech.js',
  './voice.js',
  './modes.js',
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
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // la API de Google pasa derecho

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((response) => {
          if (response && response.status === 200) {
            const copy = response.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return response;
        })
        .catch(() => cached || caches.match('./index.html'));
      return cached || network;
    })
  );
});
