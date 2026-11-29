# Créditos de cortesía del visitante (10 por día)

## Objetivo

Que el chat de visitante (sin cuenta) muestre un saldo REAL de créditos de cortesía:
10 por visitante y por día, descontados mensaje a mensaje, con un aviso honesto
cuando se agotan. Hoy el badge dice "Créditos de cortesía" sin número y el
mensaje de bienvenida promete "los verás en el contador de arriba", pero el
contador no existe: el anónimo no tiene billetera y el límite real
(`chat_anon` = 100.000/hora) es ilimitado de facto.

## Problema

- El badge de créditos del panel de visitante es texto estático: no hay contador.
- El anónimo no debita a ninguna wallet (`$billUserId === null` en
  `ChatService::ask`), así que nada limita el consumo de IA del backdrop.
- El visitante no puede saber cuándo se le acaba el margen.

## Por qué

Decisión del owner (2026-11-29), elegida entre tres opciones en el chat:
**10 créditos por visitante/día** — contador real en el título, se descuenta
por mensaje y avisa honestamente al agotarse.

## Alcance

- **API**: tabla de créditos de cortesía por (corazón, visitante, día), un
  servicio que concede/consume de forma atómica, un endpoint de lectura y el
  consumo hooked en `POST /chat/completions` para los anónimos del corazón que
  lo habilita.
- **Front**: el panel lee el saldo al abrir y lo actualiza con cada respuesta;
  el chat con sesión NO cambia (muestra la wallet real).
- **No** cambia: el RAG compartido, la memoria local del visitante, el
  buscador BCN, la billetera ni el widget corporativo (PoC).

## Restricciones

- Código, identificadores y comentarios en inglés; copy de UI en español neutral.
- Migración nueva (nunca SQL a mano sobre la base); el saldo lo lleva el
  servicio, no un UPDATE suelto.
- No tocar el trabajo sin commitear del owner en el repo de la API
  (`app/Chat/ChatService.php`, `app/Core/Response.php`, `app/Credits/*`,
  `app/Legal/*`, `app/Notify/*`, `app/Payments/*`, `app/Rag/*`,
  `app/Heart/Hosting/`, `app/Rest/HostingController.php`,
  `migrations/074_hosting.sql`).
- Sin push de la API sin autorización del owner (los commits quedan locales).
- Front en `main` (GitHub Pages) con work-unit commits.
- El contador es por navegador (cookie `anon_id` httpOnly del propio servidor),
  no un id que mande el cliente.

## Ruta por tarea

| Tarea | Repo | Ruta | Trigger |
| --- | --- | --- | --- |
| T1 | API | delegada | writer: 2+ archivos no triviales (migración + servicio) |
| T2 | API | delegada | writer: parche de ruta + config + scope de rate limit |
| T3 | front | delegada | writer: 2 archivos no triviales (panel + widget) |
| T4 | ambos | delegada (per-action) | verificación en producción |

## Checklist

- [x] **T1 — Tabla + servicio de créditos de cortesía** (API)
  - `migrations/083_guest_courtesy_credits.sql`: tabla `guest_courtesy_credits`
    (id, heart_id, visitor_key, grant_day, granted, remaining, timestamps) con
    UNIQUE (heart_id, visitor_key, grant_day).
  - `app/Chat/GuestCourtesyCredits.php`: `grantFor(heart)` (config por corazón,
    0 = apagado), `remaining(heart, visitor, grant)` (lectura pura: sin fila no
    escribe nada), `consume(heart, visitor, grant, credits)` (alta + decremento
    atómico con `remaining >= credits`), `resetAtIso()` (medianoche de
    America/Santiago).
  - Checks: `php -l` en el servicio, la migración es idempotente
    (`CREATE TABLE IF NOT EXISTS`).
- [x] **T2 — Endpoint + consumo en el chat + config** (API)
  - `GET /chat/courtesy-credits` (anónimo): devuelve
    `{enabled, granted, remaining, reset_at}`; usa la cookie `anon_id` que ya
    emite `ensure_anon_visitor_id()`; limitado con un scope propio
    (`chat_credits`) para no comer el presupuesto del chat.
  - `POST /chat/completions`: para un anónimo del corazón con concesión > 0,
    consume 1 crédito ANTES de llamar a la IA; si se agotó, responde 402 con
    un mensaje amable (sin culpar) y NO llama a la IA; si respondió bien,
    incluye `courtesy_credits` (restantes) en `data`.
  - `config/config.example.php`: documenta
    `content.guest_courtesy_credits` (por defecto 0 = apagado) y
    `content.guest_courtesy_credits_by_heart` (ej. `asisjud => 10`).
  - Checks: `php -l public/index.php`, `curl` al endpoint nuevo, una corrida
    real de chat anónimo que descuente 1 crédito.
- [x] **T3 — Contador real en el panel** (front)
  - Al abrir el panel: `GET /chat/courtesy-credits` → el badge muestra
    "Quedan N créditos" (y "Sin créditos de cortesía hoy" cuando es 0).
  - Tras cada respuesta: `data.courtesy_credits` actualiza el badge.
  - Si la API dice `enabled: false`, el badge conserva su etiqueta estática.
  - El chat con sesión no cambia (sigue mostrando la wallet real).
  - Checks: `node --check` en los dos JS, corrida en producción con contador
    que baja de 10 a 9 tras un mensaje.
- [ ] **T4 — Verificación en producción**
  - Anónimo: abre el panel → ve 10; pregunta → ve 9; al agotar, mensaje
    amable y badge en 0. Sin errores de consola.
  - Con sesión: el badge sigue mostrando la wallet real, sin courteous credits.
- [ ] **T5 — Cierre**: ODD + espejo Engram + resumen de sesión.

## Criterios de aceptación

- El visitante ve un número real de créditos de cortesía en el título del chat.
- El número baja 1 por mensaje y se renueva a la medianoche de Chile.
- Al agotarse, el chat se detiene con un mensaje amable que explica el
  siguiente paso (reintentar mañana), sin culpar a la persona.
- El chat con sesión, el PoC corporativo y el WSP no cambian de comportamiento.

## Checks aplicables

- `php -l` en cada archivo PHP tocado.
- `node --check` en cada JS tocado.
- `curl` al endpoint nuevo (anónimo y con corazón sin concesión).
- Chrome headless (CDP) sobre producción: contador antes/después de un mensaje.

## Progreso

- **T1 — API (tabla + servicio): LISTO.** `migrations/083_guest_courtesy_credits.sql`
  (`guest_courtesy_credits`, UNIQUE por corazón/visitante/día) y
  `app/Chat/GuestCourtesyCredits.php` (`grantFor`, `remaining` — lectura pura,
  sin filas nuevas —, `consume` atómico con guarda `remaining >= :credits`, y
  `resetAtIso` a la medianoche de America/Santiago). Migración aplicada
  (idempotente) y verificada con SHOW TABLES / SHOW COLUMNS. Commit local
  `e22f6f0` (sin push).
- **T2 — API (endpoint + consumo): LISTO.** `GET /chat/courtesy-credits`
  (anónimo, clave = cookie httpOnly `anon_id` del servidor, scope de rate
  limit propio `chat_credits` para no comer el presupuesto del chat) y el
  consumo de 1 crédito ANTES de la llamada a la IA en `POST /chat/completions`
  (402 amable `GUEST_CREDITS_EXHAUSTED` sin llamar a la IA; `courtesy_credits`
  en la respuesta exitosa). Commits locales `7a212c6` (sin push).
  Verificado en vivo: GET → `granted:10, remaining:10`; una vuelta real de
  chat → `courtesy_credits: 9`; al agotar → 402 en 0,03 s (la IA no se llamó);
  con sesión → 401; en un corazón sin concesión → `enabled:false` y 0 filas.
- **T3 — front (contador en el panel): LISTO.** El panel lee la concesión al
  abrir (`loadCourtesyCredits`, con el corazón que ya declara) y la pinta solo
  con lo que reporta el servidor; 0 → "Sin créditos de cortesía hoy"; el chat
  con sesión sigue mostrando la wallet real (el widget solo reenvía
  `courtesy_credits` cuando la respuesta no trae `balance`). Commit `2eea322`.
- **Pendiente**: T4 (verificación en producción con navegador) y T5 (cierre).

## Próximo paso

T4: corrida real en producción (contador antes/después de un mensaje, sin
errores de consola).
