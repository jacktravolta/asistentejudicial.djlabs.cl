// Tests for the speech chunking: the guarantee is that NO TEXT IS LOST and
// that no piece crosses Chrome's ~15 s ceiling.
//
// Run: node tests/speech_chunks_test.mjs
import {
  TTS_CHUNK_MAX,
  TTS_CHUNK_MIN,
  TTS_CHUNK_MAX_MERGED,
  splitForSpeech,
  mergeShortChunks,
  halveForRetry,
} from '../js/speech-chunks.js';

let failures = 0;
function check(name, cond, extra = '') {
  if (cond) {
    console.log('  ok  ' + name);
  } else {
    failures++;
    console.log('  FAIL ' + name + (extra ? ' -> ' + extra : ''));
  }
}

const LONG =
  'Hola, soy Asistente Fenix Legal, asistente judicial. ' +
  'Segun el documento que adjuntaste, la carta de despido fue emitida el 12 de noviembre de 2026. ' +
  'La antiguedad de la trabajadora es de 7 anos, 8 meses y 9 dias, y la remuneracion bruta era de $1.850.000. ' +
  'No se pagó la indemnizacion sustitutiva del aviso previo de 30 dias. ' +
  'Cada pregunta adicional que hagas sobre este documento sera respondida con el mismo contexto. ' +
  'El plazo para reclamar prescribe en 3 anos contados desde la notificacion. ' +
  'Cualquier duda adicional, escribe tu pregunta con los datos que tengas a la mano.';

console.log('speech_chunks_test');
console.log('- split:');
{
  const chunks = splitForSpeech(LONG, TTS_CHUNK_MAX);
  check('produce pieces', chunks.length > 1, 'length=' + chunks.length);
  check('no piece over the ceiling', chunks.every((c) => c.length <= TTS_CHUNK_MAX),
    'max=' + Math.max(...chunks.map((c) => c.length)));
  check('keeps every word', chunks.join(' ').replace(/\s+/g, ' ').trim() === LONG.replace(/\s+/g, ' ').trim());
}
{
  const sinEspacios = 'palabraconmuchasletrasylasoracionesqueno tienen ningun espacio';
  const chunks = splitForSpeech(sinEspacios, TTS_CHUNK_MAX);
  check('cuts a long wordless run', chunks.every((c) => c.length <= TTS_CHUNK_MAX),
    'max=' + Math.max(...chunks.map((c) => c.length)));
  check('does not lose a wordless run', chunks.join('') === sinEspacios);
}
{
  check('empty text does not explode', Array.isArray(splitForSpeech('', TTS_CHUNK_MAX)));
}

console.log('- merge:');
{
  const chunks = mergeShortChunks(['Hola.', 'Sí.', 'Esta es una oración bastante más larga que el mínimo para que se quede.']);
  check('merges the short fragments', chunks.length < 3, 'length=' + chunks.length);
  check('no fragment under the minimum (except the first)',
    chunks.slice(1).every((c) => c.length >= TTS_CHUNK_MIN) || chunks.length === 1,
    JSON.stringify(chunks.map((c) => c.length)));
  check('merged piece stays under the merged ceiling',
    chunks.every((c) => c.length <= TTS_CHUNK_MAX_MERGED),
    'max=' + Math.max(...chunks.map((c) => c.length)));
  check('merging does not lose text',
    chunks.join(' ').replace(/\s+/g, ' ') === ['Hola.', 'Sí.', 'Esta es una oración bastante más larga que el mínimo para que se quede.'].join(' ').replace(/\s+/g, ' '));
}
{
  const chunks = mergeShortChunks(['Uno.', 'Dos.']);
  check('a short tail is glued to the previous piece', chunks.length === 1, JSON.stringify(chunks));
  check('the glued tail keeps the text', chunks[0].includes('Dos.'));
}

console.log('- retry split:');
{
  const piece = 'Esta es una pieza de texto que hay que partir por la mitad sin perder nada de lo escrito.';
  const parts = halveForRetry(piece);
  check('splits in two', parts.length === 2, JSON.stringify(parts.map((p) => p.length)));
  check('loses nothing', parts.join(' ') === piece, JSON.stringify(parts));
}
{
  const piece = 'corto';
  const parts = halveForRetry(piece);
  check('a wordless piece is NOT split (it would become two words)', parts.length === 1, JSON.stringify(parts));
  check('the wordless piece survives intact', parts.join('') === piece, JSON.stringify(parts));
}
{
  const piece = 'https://ejemplo.cl/ruta/sin/espacios';
  const parts = halveForRetry(piece);
  check('a URL is not split either', parts.join('') === piece, JSON.stringify(parts));
}

console.log('- guarantee: the whole text survives the full pipeline');
{
  const pieces = mergeShortChunks(splitForSpeech(LONG, TTS_CHUNK_MAX));
  const rejoined = pieces.join(' ').replace(/\s+/g, ' ').trim();
  check('every character of the answer is spoken',
    rejoined === LONG.replace(/\s+/g, ' ').trim(),
    'len ' + rejoined.length + ' vs ' + LONG.length);
  check('no piece can reach Chrome\'s 15 s ceiling',
    pieces.every((c) => c.length <= TTS_CHUNK_MAX_MERGED),
    'max=' + Math.max(...pieces.map((c) => c.length)));
}

console.log(failures === 0 ? '\nALL GREEN' : '\n' + failures + ' FAILURES');
process.exit(failures === 0 ? 0 : 1);
