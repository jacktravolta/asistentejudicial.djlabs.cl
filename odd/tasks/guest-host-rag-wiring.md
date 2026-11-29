# Front: RAG compartido del propio sitio para el chat de visitante

## Objetivo

Que el chat de visitante tenga, desde la primera consulta, el conocimiento del **propio
sitio** (asisjud.djlabs.cl) disponible en su RAG, y que ese conocimiento sea **uno solo
compartido**: no se crea ni se duplica por usuario ni por sesión.

## Problema

1. El chat de visitante no tiene memoria ni usa buscadores: el contexto del sitio no
   está disponible para el visitante.
2. Lo que el owner pide: al abrir el chat por primera vez, el sistema debe tomar la data
   del propio host y dejarla en un RAG accesible a esa sesión.

## Decisiones del owner (2026-11-28)

| Decisión | Regla |
|---|---|
| Scope | **Un RAG compartido** con la data del sitio para todos los usuarios y sesiones. |
| Creación | **Solo si no existe.** Si ya está, todas las sesiones lo reutilizan tal cual. |
| Frescura | **Si la página cambia, el RAG se actualiza.** El conocimiento no puede quedar viejo en silencio. |
| Cableado | Las funcionalidades ya existen: **solo hay que cablearlas**, no reescribir el scrape. |

## Diseño verificado (evidencia en el install de producción)

| Pieza existente | Evidencia | Qué aporta |
|---|---|---|
| `App\Content\SiteContentIngest::ingestDeep()` | `app/Content/SiteContentIngest.php:134` | Crawl del mismo dominio (máx. 10 páginas, 60 s), extracción en 10 capas y `purgeSource()` + re-ingest = **reemplazo al re-ingerir** (la actualización). |
| Scope `global` | `app/Rag/KnowledgeBase.php:153-193` (global exige `userId = null`) | Una fuente global no pertenece a ningún usuario. |
| Lectura del chat | `app/Chat/ChatService.php:830-845` (`retrieveChunks`) | **El scope global se busca SIEMPRE**; un invitado (`$userId === null`) recibe exactamente los chunks globales del heart activo. |
| Aislamiento por heart | `app/Chat/ChatService.php:847-850` + `knowledge_chunks.heart_id` | La fuente global del sitio queda acotada al heart `asisjud`: no se filtra a otros corazones. |
| Resolución del heart | `app/Rest/HeartResolver.php:48-91` | body `heart` > query > header `X-Heart-Id` > heart de la instalación. |
| Rate limit | `app/Core/RateLimits.php` | Base para limitar el disparo anónimo. |
| `/rag/sources` (panel) | `public/index.php:6030` + `RagController::listSources` | Lista fuentes **user-scope** del dueño autenticado; no sirve para la fuente global. |

### Hueco real (mínimo, no es reescribir el scrape)

1. `SiteContentIngest` escribe **solo** scope `user` (hardcodea `'user'` y exige `userId`).
   Hay que agregarle un modo **global** (param opcional, retrocompatible) con un
   `source_id` determinístico por heart.
2. No existe un endpoint "asegura la fuente del sitio". Hay que agregar uno **anónimo y
   rate-limited** que use el pipeline existente:
   - si la fuente no existe → crawl + ingest global → `created`;
   - si existe y está fresca → `reused` (sin crawl);
   - si existe y venció el TTL → re-crawl + re-ingest (reemplaza) → `refreshed`.
3. El front debe dispararlo en el **primer open del chat de visitante**.

### Decisiones de implementación

| Tema | Decisión |
|---|---|
| URL a scrapear | **Nunca** la manda el cliente (SSRF). Mapa server-side `content.site_by_heart` (config, gitignored) con `asisjud => https://asisjud.djlabs.cl/`. Sin entrada → 400. |
| Source id | Determinístico por heart: `site_` + 31 hex de `md5('site|'.$heart)` (36 chars, `CHAR(36)`). |
| Existencia | `SELECT id, updated_at FROM knowledge_sources WHERE id = :id` (scope global, heart). |
| Frescura | TTL configurable `content.site_source_ttl_hours` (default 6 h) + `force` solo para admin autenticado. Sin cambios de esquema. |
| Concurrencia | Lock MySQL `GET_LOCK('site_rag_<heart>', 0)`; si está ocupado → `busy` y el front continúa sin bloquear. |
| Abuso | Rate limit por IP en el endpoint anónimo; el crawl es compartido, no por visitante. |
| UI | Al primer open: estado "Preparando el asistente con la información del sitio…" con timeout; si falla, el chat sigue funcionando (best-effort). |

## Alcance

- `app/Content/SiteContentIngest.php`: modo global retrocompatible.
- Endpoint nuevo `POST /rag/site-source/ensure` (anónimo, rate-limited, lock).
- `config/config.php`: `content.site_by_heart` + TTL (gitignored, con backup).
- Front: disparo en el primer open del chat de visitante (`js/visitor-chat-panel.js`).

Fuera de alcance: `/session-context` (memoria server-side del chat), buscadores del RAG,
cambios de esquema, y cualquier cambio en los flujos ley-datos/analyzer.

## Checklist

- [ ] T1 `SiteContentIngest`: modo global retrocompatible (scope + source id por heart).
- [ ] T2 Endpoint `POST /rag/site-source/ensure` (created/reused/refreshed/busy) con lock y rate limit.
- [ ] T3 Config `content.site_by_heart` + TTL (backup del config).
- [ ] T4 Front: disparo en el primer open + estado de preparación + guard local.
- [ ] T5 Checks (creado una vez, segundo visitante reutiliza, cambio → refresh) + commits + publicación.

## Criterios de aceptación

- El primer clic de un invitado deja el sitio en el RAG **global** del heart `asisjud` y el
  chat ya responde con ese contexto.
- Un segundo visitante NO crea una segunda fuente: `reused`.
- Pasado el TTL (o con `force` de admin), la fuente se reemplaza (no se duplica) y el chat
  ve el contenido nuevo.
- Ningún visitante puede hacer que la API scrapee una URL arbitraria.

## Progreso

- Diseño verificado contra el código de producción.
- **T1–T3 hechos y verificados** en el install de producción
  (`app/Content/SiteContentIngest.php` con modo `global`, `app/Rest/SiteSourceController.php`,
  ruta `POST /rag/site-source/ensure`, `content.site_by_heart.asisjud` + TTL 6 h).
- **Corrida real** (`heart=asisjud`): `created` → 3 páginas, 13.716 caracteres,
  5 chunks, `status=indexed`; segunda llamada → `reused` en 40 ms. La fuente quedó
  `scope=global`, `user_id=NULL`, `heart_id=asisjud`: **una sola, compartida**.
- **Recuperación desde el ámbito de invitado** verificada con la misma consulta que
  usa el chat (`search(..., 'global', null, ...)`): devuelve los chunks del sitio.
- Endpoint público por el túnel: `POST https://api.djlabs.cl/rag/site-source/ensure` → `reused`.
- **T4 hecho**: `js/site-rag-bootstrap.js` (disparo con ventana de 6 h por navegador)
  + enganche en el primer open de `js/visitor-chat-panel.js`.
- **El primer mensaje espera la fuente** (`beforeSend` en `chat-widget.js`): el
  mensaje se retiene hasta que el RAG está listo, con techo de 20 s. Un `busy`
  del servidor no se memoriza, así el siguiente open reintenta.
- **T5 hecho**: commits `d1dd6a6`, `f522075` (front, publicados en `origin/main`) y
  `92c13d1`, `24e9d21` (API, rama de producción, **solo local**).

### Bug encontrado por la verificación end-to-end: el heart equivocado

`resolveHeart()` devuelve el heart de la **instalación** de la API (`/ui/theme` →
`default`), no el heart que declara este front (`wallet-heart.js` → `asisjud`).
Como en el body el heart gana sobre el header `X-Heart-Id`, el chat pedía el RAG
del heart `default` (vacío) y debitaba el heart equivocado.

Evidencia: la primera pregunta del invitado respondía "no tengo esa información en
el contexto" con 469 tokens de entrada (sin contexto) y **7 fuentes / 3.625 tokens**
después del fix.

Fix acotado al chat (`js/app.js` y `js/visitor-chat-panel.js`): `window.WALLET_HEART
|| resolveHeart()`. **No** se tocó `js/heart.js` a propósito: el formulario de
contacto seguiría yendo a `default` (su comportamiento actual) y el canal de correo
de `asisjud` acumula errores de entrega.

### Memoria y buscadores del chat de visitante

- **Buscadores: vivos, y son BCN.** El buscador real de producción es la consulta
  al **BCN** (texto oficial de las normas), no un motor web: `resolveLawContext()`
  corre en cada turno y resuelve las referencias legales de la pregunta y del
  contexto recuperado. Verificado como invitado: *"¿Qué dice la ley 21.719 sobre el
  tratamiento de datos personales?"* → respuesta con el texto oficial, la vigencia
  (15 de octubre de 2027) y `Fuente oficial: Ley 21.719 — enlace 1`.
- El bloque legacy *"BÚSQUEDA AUTOMÁTICA"* (que además usaba Google CSE) quedó
  **inerte**: solo corría con `$chunks === []` y con el RAG del sitio ya no hay
  turnos sin chunks. Es redundante (hace lo mismo que `resolveLawContext`) y **no
  se tocó**: la rama `feat/precedentes-web` ya lo eliminó a favor de
  `resolveLawContext`. `precedents.google_cse` está configurado pero **no lo usa
  ningún código de producción**: el buscador web pertenece al trabajo de la rama.
- **Memoria: implementada.** El hilo del invitado se guarda en **su navegador**
  (`aj:guest-thread:v1:<heart>`, tope de 6 turnos y 800 caracteres por turno) y se
  restaura al recargar. Nada del visitante se persiste en el servidor (Ley 21.719,
  retención mínima): el único copia que viaja es el `history` que la petición ya
  llevaba. Botón **"Borrar conversación"** (`#visitor-chat-clear`) para que el
  visitante lo elimine cuando quiera.
  - Alcance: **solo anónimos** (`currentUserId() === ''`). El chat con sesión no
    lee ni escribe el hilo local: su hilo vive en el servidor.
  - Verificado en producción (Chrome headless, 390x844, sin interceptar nada):
    pregunta → 3 burbujas; **recarga → las mismas 3**; "Borrar" → 1 burbuja (solo
    el saludo) y la clave fuera de `localStorage`; recarga → 1 burbuja.
  - Endurecido: entrada malformada se descarta y se borra sola, topes de turnos y
    caracteres, `try/catch` en cada acceso a `localStorage` (modo privado) y un
    contador de generación para que una respuesta en vuelo no resucite un hilo
    recién borrado.
  - Commit: `d024bbb` (publicado en `origin/main`).

### Cabecera del chat: saldo y controles (petición del owner)

- **El saldo no se mostraba nunca.** El badge de saldo del widget existía pero
  solo recibía `classList.add('hidden')` (4 veces, con el comentario *"Sin display
  de saldo restante en chat (ver issue #95791)"*): nunca se escribía texto ni se
  lo mostraba. El saldo sí llegaba por `onBalanceChange`, pero el chat no lo
  pintaba. El owner pidió el saldo de vuelta en el chat (2026-11-29), así que se
  revierte esa decisión: el badge ahora muestra **"N créditos"** junto al título,
  desde el primer momento (el host lo pasa en `options.balance`) y se actualiza
  con cada respuesta, cobro de locución y borrado de documento.
- **El título del panel de visitante estaba oculto** por una regla CSS
  invertida (`.visitor-chat-panel:not(.is-minimized) .visitor-chat-panel-title
  { display: none; }`): con el panel abierto, el título no se veía. El panel
  minimizado se oculta con `hidden`, así que la regla no servía para nada.
- **Cabecera nueva**: título + créditos en un bloque a la izquierda
  (`.visitor-chat-heading`) y los tres botones (minimizar, maximizar, borrar)
  anclados a la derecha (`margin-left: auto`).
- Verificado en producción (Chrome headless, 390x844): invitado → título
  "Consultas legales" visible (112 px) con el badge "Créditos de cortesía" en la
  misma línea y el último botón pegado al borde derecho (371 px = borde - padding);
  con sesión → badge **"9940 créditos"** junto a "Asistente legal", visible, sin
  errores de consola.
- Commit: `29747d5` (publicado en `origin/main`).

## Próximo paso

Cerrado. La fuente compartida se refresca sola cuando vence el TTL de 6 h.

Pendiente de decidir por el owner:
- Los commits de la API (`92c13d1`, `24e9d21`) son **locales**: la producción corre
  desde este working tree, pero no hay rama remota que los contenga.
- `rag.top_k` = 5: el nombre del abogado quedó fuera del top-5 en algunas preguntas.
- Memoria entre dispositivos para el visitante: requeriría persistir el hilo del
  anónimo en el servidor (atribución a un dueño), lo que contradice la retención
  mínima de la Ley 21.719. Hoy la memoria es local a propósito.
