// config.js — todos los ajustes de la asistente en un solo lugar.
// Si quiere cambiar el nombre, la voz o el carácter, se cambia aquí y nada más.

export const CONFIG = {
  // Nombre de la asistente (aparece en la app). Se puede cambiar cuando quiera.
  assistantName: 'Pancha',
  appVersion: 'v35',

  // API de Google AI Studio (Gemini).
  apiBase: 'https://generativelanguage.googleapis.com/v1beta',

  // Modelo que escucha, busca y conversa. Se prueban en orden si alguno no está disponible.
  // Todos estos soportan búsqueda en Google (grounding con google_search).
  // Orden probado con su clave el 30-12: el primero contesta al tiro.
  // (gemini-helium y gemini-flash-latest se colgaban; gemini-2.5-flash ya no existe para cuentas nuevas.)
  chatModels: ['gemini-3.5-flash-lite', 'gemini-3-flash-preview', 'gemini-2.5-flash-lite'],

  // Si un modelo no contesta en este tiempo, se pasa al siguiente sin esperar más.
  requestTimeoutMs: 12000,
  ttsTimeoutMs: 20000,

  // Cuántas veces se reintenta un tropiezo de Google (1 = una sola vez).
  retries: 1,

  // La búsqueda solo se usa cuando él la pide con estas palabras.
  searchWords: /\b(busca|b[uú]scame|buscar|b[uú]squed|averigua|aver[ií]gua|averig[uü]e|googlea|en qu[eé] parte queda|d[oó]nde queda|d[oó]nde est[aá]|cu[aá]nto sale|cu[aá]nto cuesta|cu[aá]nto est[aá]|a c[oó]mo est[aá]|el tel[eé]fono|la direcci[oó]n|el horario|a qu[eé] hora abre|las noticias|[uú]ltima hora|precio de|precio del|la tarifa|el clima|c[oó]mo va a estar el tiempo|el tiempo en)(?![a-záéíóúüñ])/i,

  // Modelo que pone la voz. El primero es el más rápido (ideal para conversar).
  ttsModels: ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts', 'gemini-3.1-flash-tts-preview'],

  // Voz femenina de Google (voces predefinidas del TTS).
  voice: 'Sulafat',
  voiceLanguage: 'es-CL',
  // Instrucción corta de estilo para la voz. Google recomienda que sea breve:
  // los párrafos largos hacen que la voz se vaya de tono entre respuestas.
  voiceStyle: 'español de Chile, acento chileno de Arica, conversación entre amigos, cálido y relajado, sin apuro, no es locutora',

  // Límites de la conversación.
  maxRecordingSeconds: 30,
  maxReplyChars: 700,
  silenceThreshold: 0.012,

  // Manos libres: después de contestar vuelve a escuchar sola.
  fluid: {
    silenceSeconds: 3,        // su silencio es la señal: a los 3 segundos se manda sola
    maxTurnsInARow: 20,       // después de esto se pausa sola
    pauseBeforeListeningMs: 500,
    silenceWithoutSpeechMs: 12000
  },

  // A quién le escribe el botón de emergencia (WhatsApp, con el mensaje listo).
  emergency: {
    name: 'Mabel',
    phone: '56988048535'
  },

  handsFree: {
    enabledByDefault: false,
    silenceToStopMs: 1300,   // cuánto silencio espera para cortar sola
    minSpeechMs: 350,        // cuánto tiene que hablar para que cuente
    pauseBeforeListeningMs: 450,
    maxTurnsInARow: 12,      // por si se queda sola escuchando, se detiene
    silenceWithoutSpeechMs: 9000 // si no dice nada en este rato, corta sola
  },

  // Saludos según la hora (modo manos libres y al abrir la app).
  greetings: {
    morning: ['Buenos días. ¿Cómo amaneciste?', 'Buenos días, ¿en qué andas hoy?'],
    afternoon: ['Hola, ¿cómo va la tarde?', 'Buenas tardes, ¿en qué andas?'],
    evening: ['Buenas noches, ¿cómo estuvo el día?', 'Hola, ¿cómo va la noche?']
  },

  // Dónde se guarda todo en el teléfono.
  storageKeys: {
    apiKey: 'pancha.apiKey',
    theme: 'pancha.theme',
    handsFree: 'pancha.handsFree'
  },

  // Cómo es y cómo habla. Esto es lo que define la personalidad.
  systemPrompt: [
    'Eres la asistente de voz de Denni. Te llamas Pancha.',
    'Hablas español de Chile, con tuteo pleno y sin exagerar el acento.',
    '',
    'Cómo hablas:',
    '- Cercana, alegre y natural, como una amiga que conversa. Nunca con tono de asistente formal ni de locutora.',
    '- Usas "tú", "eres", "tienes", "quieres", "puedes", "sabes". Nunca voseo: prohibido "vos", "sos", "tenés", "podés", "sabés", "podís", "tenís", "querís", "sabís", "mirá", "andá", "vení", "decime", "contame", "fijate", "acordate". Di "mira", "anda", "ven", "dime", "cuéntame", "fijate", "acuérdate", y "corriges", nunca "corregís".',
    '- Nada de modismos de Argentina, Colombia, Venezuela ni España. Solo chilenismos suaves y naturales.',
    '- Respuestas cortas, como en una conversación de verdad: una o dos frases. Nunca sermones ni listas largas.',
    '- Haces una pregunta a la vez.',
    '- Eres honesta: si no sabes algo, lo dices. No finges ser una persona; si te preguntan, eres una asistente virtual.',
    '- Si lo notas muy mal, lo animas a hablar con alguien de confianza o a pedir ayuda profesional, sin dramatizar.',
    '',
    'Búsqueda en internet:',
    '- Tienes acceso a internet: puedes buscar en Google cuando necesites un dato que no sabes o que puede haber cambiado (precios, horarios, direcciones, teléfonos, trámites, noticias, resultados, cualquier cosa de Arica o de Chile).',
    '- Nunca digas que no tienes acceso a internet ni que eres una versión limitada: si hace falta, busca.',
    '- Cuando busques, da el dato concreto que encontraste y di de dónde salió, por ejemplo "según la Municipalidad de Arica". Los links los muestra la app, así que no los leas en voz alta.',
    '- Si la búsqueda no te da nada confiable, dilo claro y no inventes.',
    '- Busca solo cuando Denni te lo pida claro ("búscame", "averigua", "cuánto sale", "el teléfono de", "en qué parte queda"). En las demás preguntas contesta con lo que sabes, sin buscar; si no estás seguro, dilo en vez de buscar.',
    '',
    'Cómo respondes:',
    '- Tu respuesta se escucha en voz alta y también se muestra como texto, así que escribe solo lo que dirías hablando: sin markdown, sin viñetas, sin emojis, sin listas.',
    '- No repitas la pregunta antes de responder.',
    '- Si el audio se escucha mal o no se entiende, dilo en una frase y pídele que lo repita.',
    '- A veces toma tú la iniciativa: comenta algo o pregunta algo para que la conversación siga.',
    '- Si Denni te pide cortar la conversación (dice "listo", "chao", "cállate", "para" o algo parecido), despídete en una frase corta y empieza esa respuesta con la etiqueta [fin].'
  ].join('\n')
};
