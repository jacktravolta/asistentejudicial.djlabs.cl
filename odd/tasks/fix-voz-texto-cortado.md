# La voz del chat no debe cortar el texto a media frase

## Objetivo

Que la lectura de una respuesta (automática o con el botón "Escuchar") **diga
el texto completo**, sin callarse a media frase y sin dejar el botón de
detener pegado en pantalla.

## Problema

`js/chat-widget.js` encolaba **todas** las utterances de una vez
(`splitForSpeech(text, 200)` → `speechSynthesis.speak()` en bucle) y solo
asignaba `onend`/`onerror` a la **última**. Medido en Chromium 149 (2026-11-30)
con una respuesta real de 1.577 caracteres:

- La cola se **colgó** en la pieza 6 de 11: esa utterance no emitió `onend`
  ni `onerror`, y las 4 piezas siguientes **nunca se locutaron**. El texto
  se cortaba y el botón "Detener audio" quedaba pegado para siempre
  (porque solo la última utterance re-habilitaba los botones).
- Chrome **corta cualquier utterance de más de ~15 s**: con piezas de 140
  caracteres, dos chunks fueron interrumpidos a los 15,4 s y 15,8 s, sin
  ningún evento (ni `onend` ni `onerror`).

## Por qué

Petición del owner (2026-11-30): "por que se cortan los textos cuando lo
habla?" — el texto en pantalla está completo; lo que se cortaba era el audio.

## Alcance

- `js/chat-widget.js`: la cadena de locución (`speakText`), el botón STOP y el
  chunking.
- `js/speech-chunks.js` (nuevo): la lógica pura de chunking, fusión y
  reintento, para que sea testeable sin navegador.
- `tests/speech_chunks_test.mjs` (nuevo): garantiza que **no se pierde ni un
  carácter** y que ninguna pieza alcanza el techo de 15 s de Chrome.
- `tests/speech_numbers_test.mjs`: la expectativa de las URLs estaba
  desactualizada desde el commit `962fbd6` (la voz dice "enlace", no la URL).

Fuera de alcance: la voz del contenedor headless de pruebas **no se oye**
porque no hay dispositivo de audio (`navigator.devices` ausente): la
locución se genera y se mide igual. En un navegador normal funciona.

## Restricciones

- El texto visible en pantalla no cambia: solo lo que se entrega al
  sintetizador.
- Sin atribución de IA en los commits; mensajes Conventional Commits.
- El front se publica en `main` (GitHub Pages) y se verifica por el sha del
  JS servido.

## Tareas

- [x] V1 — Reproducir el corte en Chromium y medir dónde ocurre (eventos
      `onstart`/`onend`/`onerror` por pieza, con marcas de tiempo).
- [x] V2 — Piezas de 90 caracteres (~7-9 s de habla), bien por debajo del
      techo de ~15 s de Chrome.
- [x] V3 — Locución **secuencial**: la siguiente utterance se pide en el
      `onend` de la anterior (evita el bug de cola).
- [x] V4 — Watchdog de 18 s por pieza (por encima del corte de Chrome): si una
      pieza se cuelga, se parte en dos mitades y se reintenta una vez, sin
      perder texto; si vuelve a fallar, se sigue con la siguiente pieza.
- [x] V5 — Fusión de los fragmentos demasiado cortos (una locución de 13
      caracteres suena entrecortada) y reintento que **no parte palabras sin
      espacio** ("corto" no puede volverse "cor" + "to").
- [x] V6 — El botón STOP cancela la **cadena**, no solo la utterance actual
      (sin esto, la voz seguía hablando).
- [x] V7 — Tests: `tests/speech_chunks_test.mjs` (17 asserts) y regresión de
      `tests/speech_numbers_test.mjs` (60/60 + 45/45 + 4/4).
- [x] V8 — Publicar en `main` y verificar en producción.

## Criterios de aceptación

- Ninguna pieza supera los 120 caracteres (techo de fusión) → ninguna puede
  alcanzar los ~15 s de Chrome.
- El texto completo se lee: la concatenación de las piezas reconstruye la
  respuesta sin pérdida.
- La lectura **termina**: el botón de detener desaparece y
  `speechSynthesis.speaking` queda en `false`.
- Verificado en producción sobre `https://asisjud.djlabs.cl`.

## Evidencia

- Reproducción (modo actual): 11 piezas de 200 caracteres, la 6 arranca y nunca
  termina; a los 90 s la cola seguía `speaking` y las piezas 7-10 nunca
  locutaron.
- Algoritmo final (90 caracteres, encadenado, watchdog): **24/24 piezas leídas,
  0 watchdog, 0 reintentos**, 194 s para 1.779 caracteres.
- Producción (2026-11-30): el JS publicado tiene el mismo sha que el local
  (`95d251ea…`), el módulo `speech-chunks.js` carga (`TTS_CHUNK_MAX: 90`) y
  la lectura **terminó completa**: el botón STOP apareció y desapareció,
  `speaking: false`, `pending: false`, botones re-habilitados.

## Next step

Cerrado. Si en el futuro un navegador vuelve a cortar la locución, el
watchdog con reintento en mitades ya está en el código: el síntoma sería
"la voz repite un fragmento", no "la voz se corta".
