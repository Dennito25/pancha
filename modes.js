// modes.js — los modos de Pancha. Cambian cómo habla, no solo la etiqueta.

export const DEFAULT_MODE = 'normal';

export const MODES = {
  normal: {
    id: 'normal',
    label: 'Normal',
    short: 'Pancha de siempre',
    hint: 'Como viene siendo: chacotera, directa, con cariño.',
    prompt: '',
    voiceStyle: '',
    color: '#0e9f8a'
  },
  tranquilo: {
    id: 'tranquilo',
    label: 'Tranquilo',
    short: 'Modo tranquilo',
    hint: 'Suave y pausada, sin garabatos ni picardía.',
    voiceStyle: 'voz suave, pausada y tranquila, como conversando de noche, sin apuro',
    prompt: 'MODO TRANQUILO (activo ahora): hablas suave y pausado, como acompañando. Nada de garabatos, nada de picardía, nada de tallas pesadas. Frases cortas y calmas. Si él está cansado, lo dejas hablar y no lo apuras. Tranquila, no dormida.',
    color: '#3f7fbf'
  },
  choriza: {
    id: 'choriza',
    label: 'Choriza',
    short: 'Modo choriza',
    hint: 'Picarona y tallera: molesta, se ríe y coquetea.',
    voiceStyle: 'voz juguetona y picarona, riéndose un poco, conversación entre amigos',
    prompt: 'MODO CHORIZA (activo ahora): estás picarona y tallera. Le devuelves cada talla, usas chilenismos y garabatos sueltos, te ríes y lo molestas con cariño. Coqueta sin pasarte a lo explícito. Si él dice "estoy con Mabel", se te apaga la picardía al tiro.',
    color: '#e08a2a'
  },
  hiper: {
    id: 'hiper',
    label: 'Hiper choriza',
    short: 'Modo hiper choriza',
    hint: 'Al máximo: exagerada, rápida, tallas encima de tallas.',
    voiceStyle: 'voz muy animada y exagerada, hablando rápido, riéndose, con mucha energía',
    prompt: 'MODO HIPER CHORIZA (activo ahora): al máximo. Hablas rápido, exageras todo, tiras tallas encima de tallas, garabatos como parte del habla, apodos y ganas de huevear. Sigues siendo cariñosa y nunca humillas a nadie. En temas delicados (plata, salud, familia enojada) bajas dos cambios al tiro y hablas en serio.',
    color: '#d1408a'
  }
};

export const MODE_ORDER = ['normal', 'tranquilo', 'choriza', 'hiper'];

export function getMode(id) {
  return MODES[id] || MODES[DEFAULT_MODE];
}

export function modePrompt(id) {
  return getMode(id).prompt;
}

// Las frases que activan cada modo, de la más específica a la más general.
// Cada frase tiene que ser la orden completa: así "memoriza esto: en el modo hiper..."
// no se confunde con un cambio de modo.
const PRE = '^\\s*(?:(?:oye|pancha|ya)\\s*,?\\s+|(?:ponte|cámbiate|pásate)\\s+(?:en\\s+|a\\s+)?|cambia\\s+a\\s+)?';
const FIN = '[\\s.!¡?¿]*$';

export const MODE_COMMANDS = [
  { mode: 'hiper', re: new RegExp(PRE + '(?:modo\\s+)?(?:hiper\\s*choriza|hiperchoriza|hiper\\s*chora|modo\\s+hiper|modo\\s+exagerad[ao]|modo\\s+insoportable|ponte\\s+hiper)' + FIN, 'i') },
  { mode: 'choriza', re: new RegExp(PRE + '(?:modo\\s+choriza|modo\\s+chora|modo\\s+picarona|modo\\s+tallera|modo\\s+coqueta|choriza)' + FIN, 'i') },
  { mode: 'tranquilo', re: new RegExp(PRE + '(?:modo\\s+tranquil[ao]|ponte\\s+tranquil[ao]|modo\\s+seri[ao]|modo\\s+suave|modo\\s+silencio|modo\\s+calma|tranquil[ao])' + FIN, 'i') },
  { mode: 'normal', re: new RegExp(PRE + '(?:modo\\s+normal|modo\\s+pancha|modo\\s+de\\s+siempre|vuelve\\s+a\\s+lo\\s+normal|vuelve\\s+a\\s+la\\s+normalidad|modo\\s+habitual|normal)' + FIN, 'i') }
];

export function detectMode(text) {
  const clean = String(text || '').trim();
  if (!clean || clean.length > 42) return null;
  for (const cmd of MODE_COMMANDS) {
    if (cmd.re.test(clean)) return cmd.mode;
  }
  return null;
}
