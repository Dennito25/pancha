# Pancha — asistente de voz

App web instalable (PWA) para conversar por voz desde el teléfono. Aprietas el micrófono, hablas, y la asistente te contesta con voz y con texto.

**Etapa 1: solo la conversación por voz.** La memoria, los recordatorios, la lista de pendientes y el saludo a la hora que elijas vienen después, de a uno.

## Cómo se instala en el teléfono (Android, Chrome)

1. Abre el link de la app en Chrome.
2. Menú de los tres puntos (arriba a la derecha) → **Instalar aplicación** o **Agregar a la pantalla principal**.
3. Abre la app desde el ícono. La primera vez te va a pedir la clave de Google AI Studio: se pega en el engranaje ⚙ y queda guardada solo en ese teléfono.
4. Dale **Permitir** al micrófono cuando lo pida.

La clave gratis se consigue en `aistudio.google.com/apikey`.

## Cómo está armada

Cada función vive en su propio archivo, para poder sumar cosas sin rehacer la app:

| Archivo | Qué hace |
| --- | --- |
| `index.html` | La pantalla: micrófono, conversación, ajustes. |
| `styles.css` | Los colores y el tamaño de todo (modo día y modo noche). |
| `config.js` | Los ajustes en un solo lugar: **nombre de la asistente**, voz, modelos, límites y personalidad. |
| `gemini.js` | Habla con la API de Google (Gemini): entiende el audio y genera la voz. |
| `recorder.js` | Graba el micrófono y lo deja en un WAV liviano. |
| `player.js` | Reproduce la respuesta, con pausa y repetir. |
| `conversation.js` | La conversación de ahora. |
| `settings.js` | Guarda la clave y el modo día/noche en el teléfono. |
| `ui.js` | Junta todo: botones, estados y pantalla. |
| `app.js` | Arranca la app y registra el service worker. |
| `sw.js` | Guarda la app en el teléfono para que abra rápido y sin señal. |
| `manifest.webmanifest` | Los datos para instalarla como app. |

## Para cambiar el nombre

Se cambia en una sola línea: `assistantName` dentro de `config.js`.

## Etapas siguientes

- Memoria visible y que se pueda borrar.
- Recordatorios.
- Lista de pendientes.
- Saludo a la hora que él elija, con notificación.
- Después: calendario, clima y rutas, cada uno como módulo nuevo.

## Nota sobre la clave

La clave de Google AI Studio **no está en este repositorio**. Se guarda en el `localStorage` del teléfono y se manda directo a Google. Este repositorio es público, así que nunca hay que escribir una clave acá.
