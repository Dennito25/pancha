// app.js — arranca la app y registra el service worker (para instalarla y usarla sin señal).

import { CONFIG } from './config.js';
import { UI } from './ui.js';

const ui = new UI(CONFIG);
ui.init();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch((error) => {
      console.warn('Sin service worker:', error);
    });
  });
}

// Deja la app a mano para pruebas desde la consola del teléfono.
window.pancha = ui;
