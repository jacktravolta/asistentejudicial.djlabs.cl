# La voz del chat debe leer los números como números

## Objetivo

Que la voz de lectura (lectura automática y botón "Escuchar") pronuncie los
valores numéricos y las monedas como los lee una persona: **"$1.000" →
"mil pesos"**, no "uno punto cero cero cero".

## Problema

`js/chat-widget.js` entrega el texto CRUDO a `SpeechSynthesisUtterance`
(`speakText` → `splitForSpeech(text, 200)`). La voz lee los signos de la
puntuación: "1.000" suena "uno punto cero cero cero", "$1.000" suena "dólar
uno punto cero cero cero", "15%" suena "quince por ciento"… con el símbolo
leído letra por letra.

El texto en pantalla está correcto y **debe seguir mostrándose tal cual**: el
arreglo es SOLO sobre el texto que se entrega a la voz.

## Por qué

Petición del owner (2026-11-29): "debe pronunciarlo como número y valor, o sea
mil pesos, etc., así con cualquier valor numérico y moneda".

## Alcance

- **Motor de lectura** (nuevo): un módulo que convierte el texto a su versión
  hablable en español chileno (números, decimales, porcentajes, monedas).
- **Widget de asisjud** (`js/chat-widget.js`): `speakText()` entrega el texto
  normalizado a la voz; el texto visible y la cotización de `/tts` (que se
  cobra sobre el texto real) NO cambian.
- **Widget de la plataforma** (`api-independent/public/js/chat-widget.js`): el
  mismo arreglo, para que las dos superficies del chat hablen igual.
- **Fuera de alcance (se reporta)**: el widget corporativo embebible
  (`embed/corporate-chat.js`, dos copias divergentes que se sirven como un solo
  script) necesita el motor inlined; queda pendiente de una decisión del
  owner.

## Restricciones

- Código, identificadores y comentarios en inglés; el copy audible en español
  chileno.
- La voz NO puede tocar el texto que se muestra ni el texto que se cotiza.
- Sin dependencias nuevas, sin bundler, sin build.
- No tocar el trabajo sin commitear del owner en el repo de la API.
- El front va a `main` (GitHub Pages) con work-unit commits; la API queda
  local (sin push).

## Ruta por tarea

| Tarea | Repo | Ruta | Trigger |
| --- | --- | --- | --- |
| V1 | front | delegada | writer: módulo nuevo + widget + test (3 archivos) |
| V2 | API | delegada | writer: módulo nuevo + widget (2 archivos) |
| V3 | ambos | delegada (per-action) | verificación en producción |

## Checklist

- [x] **V1 — Motor de lectura + widget de asisjud** (front)
  - `js/speech-numbers.js` (nuevo, ES module): `numberToSpanishWords(value)` y
    `speakableText(text)`.
  - Reglas (chileñas): `$` → pesos, `US$`/`USD` → dólares, `€`/`EUR` → euros;
    "$1.000" → "mil pesos"; "$1.000,50" → "mil pesos con cincuenta centavos";
    "$1.234.567" → "un millón doscientos treinta y cuatro mil quinientos
    sesenta y siete pesos"; "15%" → "quince por ciento"; "21.719" → "veintiuno
    mil setecientos diecinueve"; "3,5" → "tres coma cinco"; "3.14" → "tres coma
    catorce"; "1.000" → "mil" (nunca "un mil"); "-5" → "menos cinco".
  - Protege (no toca) URLs, IPv4, fechas y horas.
  - `js/chat-widget.js`: `speakText()` normaliza SOLO el texto del utterance;
    `ttsQuote()` sigue cotizando el texto original.
  - `tests/speech_numbers_test.mjs` (nuevo): tabla de entrada → salida, sin
    framework (node).
  - Checks: `node --check` en los JS + el test en verde.
- [x] **V2 — Mismo motor en la plataforma** (API)
  - `public/js/speech-numbers.js` (nuevo) + `public/js/chat-widget.js`.
  - Checks: `node --check` en los JS + `php -l` donde aplique.
- [ ] **V3 — Verificación en producción**
  - Con la voz activada, el texto entregado a `SpeechSynthesisUtterance`
    contiene "mil pesos" y NO "uno punto cero cero cero"; el texto en pantalla
    sigue mostrando "$1.000".
- [ ] **V4 — Cierre**: ODD + espejo Engram + resumen de sesión.

## Criterios de aceptación

- "$1.000" se oye "mil pesos" (y "$1.000,50" → "mil pesos con cincuenta
  centavos").
- Cualquier número suelto se oye como número ("21.719" → "veintiuno mil
  setecientos diecinueve"), no dígito por dígito.
- El texto visible y la cotización de la locución no cambian.

## Checks aplicables

- `node --check` en cada JS tocado.
- `node tests/speech_numbers_test.mjs` (tabla de casos).
- Chrome headless (CDP) sobre producción: interceptando
  `SpeechSynthesisUtterance`, comprobar el texto que se hablaría.

## Progreso

- **V1 — front (asisjud): LISTO.** Motor nuevo `js/speech-numbers.js`
  (`numberToSpanishWords` + `speakableText`) y `js/chat-widget.js` con
  `speakText()` normalizando SOLO el texto del utterance; `ttsQuote()` sigue
  cotizando el texto original. Checks: `node --check` en los dos JS y
  `node tests/speech_numbers_test.mjs` en verde (73 casos).
- Commits (work units, sin push):
  - `6f565db` — `feat(voice): read numbers and currency as words`
    (motor + tests).
  - `25ad7fa` — `fix(chat): speak the normalized text without changing what is
    shown` (widget).
- Decisiones del motor (chilenas): punto = separador de miles cuando sigue
  exactamente 3 dígitos ("21.719" → 21719) y decimal en cualquier otro caso
  ("3.14" → 3.14); coma = decimal.
- **Apócopes corregidos** (decisión del owner al revisar el borrador): "cien
  mil" y "veintiún mil" (no "ciento mil" / "veintiuno mil"). El apócope se
  aplica a la última palabra del grupo y NUNCA al bloque de unidades ("ciento
  uno" se mantiene). Commit `0079ad5`.
- **V2 — plataforma (api-independent): LISTO.** `public/js/speech-numbers.js`
  (copia del motor del front, verificada con `diff` vacío) y
  `public/js/chat-widget.js` con `speakText()` normalizando. Paridad verificada
  en 15 casos (salida idéntica en ambos motores). Commit local `9dd8ee7`
  (sin push: la API sigue esperando autorización del owner).
- Commits del front (work units, sin push):
  - `6f565db` — `feat(voice): read numbers and currency as words`
    (motor + tests).
  - `25ad7fa` — `fix(chat): speak the normalized text without changing what is
    shown` (widget).
  - `0079ad5` — `fix(voice): use the standard apocopes before mil and millones`.
- Pendiente: V3 (verificación en producción) y V4 (cierre).

## Próximo paso

V3: verificar en producción qué texto se entrega al `SpeechSynthesisUtterance`
y que el texto en pantalla no cambia.
