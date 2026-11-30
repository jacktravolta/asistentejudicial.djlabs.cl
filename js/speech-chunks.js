// Chunking for the browser speech synthesizer.
//
// Chrome has two failure modes that TRUNCATE the reading:
//   1) an utterance longer than ~15 s is cut off (the voice engine gives up);
//   2) when several utterances are queued at once, Chrome can leave one of
//      them WITHOUT onend NOR onerror: the queue dies there and the rest of
//      the text is never spoken.
//
// This module owns the pure part: how the text is cut into pieces that stay
// under the ceiling, how the too-short fragments are merged, and how a cut
// piece is split for the retry. The reading chain itself lives in the widget.
//
// No dependencies and no bundler: a plain ES module.

/** Max characters per piece (~7-9 s of speech, well under Chrome's ~15 s). */
export const TTS_CHUNK_MAX = 90;
/** Fragments shorter than this are merged with a neighbour. */
export const TTS_CHUNK_MIN = 35;
/** Max length of a merged fragment. */
export const TTS_CHUNK_MAX_MERGED = 120;

/**
 * Splits text into pieces by sentence, never exceeding `maxLen` unless a
 * single sentence is longer (then it is cut by word).
 *
 * @param {string} text
 * @param {number} maxLen
 * @returns {string[]}
 */
export function splitForSpeech(text, maxLen = TTS_CHUNK_MAX) {
  const sentences = String(text || '').split(/(?<=[.!?¿¡])\s+|\n+/);
  const chunks = [];
  let current = '';
  for (const s of sentences) {
    if ((current + ' ' + s).trim().length <= maxLen) {
      current = (current + ' ' + s).trim();
    } else {
      if (current) chunks.push(current);
      // Oración individual más larga que maxLen: cortar por palabras.
      let rest = s;
      while (rest.length > maxLen) {
        let cut = rest.lastIndexOf(' ', maxLen);
        if (cut < 20) cut = maxLen;
        chunks.push(rest.slice(0, cut));
        rest = rest.slice(cut).trim();
      }
      current = rest;
    }
  }
  if (current) chunks.push(current);
  return chunks.length ? chunks : [String(text || '')];
}

/**
 * Merges the too-short fragments with a neighbour: a 13-character piece
 * sounds chopped and multiplies the events of the reading chain.
 *
 * @param {string[]} chunks
 * @param {number} [minLen]
 * @param {number} [maxLen]
 * @returns {string[]}
 */
export function mergeShortChunks(chunks, minLen = TTS_CHUNK_MIN, maxLen = TTS_CHUNK_MAX_MERGED) {
  const out = [];
  for (const chunk of chunks) {
    const last = out.length ? out[out.length - 1] : null;
    if (last && last.length < minLen && (last + ' ' + chunk).trim().length <= maxLen) {
      out[out.length - 1] = (last + ' ' + chunk).trim();
      continue;
    }
    out.push(chunk);
  }
  // El último fragmento, si quedó muy corto, se pega al anterior.
  if (out.length > 1) {
    const last = out[out.length - 1];
    if (last.length < minLen) {
      out[out.length - 2] = (out[out.length - 2] + ' ' + last).trim();
      out.pop();
    }
  }
  return out;
}

/**
 * Splits a piece in half at a word boundary: the retry of a cut piece speaks
 * the first half and then the second one, without losing text.
 *
 * A piece WITHOUT spaces (a long word, a URL fragment) is NOT split: cutting
 * it would turn one word into two ("corto" -> "cor" + "to") and the voice
 * would read them as different words.
 *
 * @param {string} piece
 * @returns {string[]}
 */
export function halveForRetry(piece) {
  const text = String(piece || '');
  if (!text.includes(' ')) return text ? [text] : [];
  const half = Math.ceil(text.length / 2);
  let cut = text.lastIndexOf(' ', half);
  if (cut < 20) cut = half;
  return [text.slice(0, cut).trim(), text.slice(cut).trim()].filter(Boolean);
}
