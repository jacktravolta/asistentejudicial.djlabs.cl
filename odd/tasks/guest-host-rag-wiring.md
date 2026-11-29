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

## Próximo paso

Cerrado. La fuente compartida se refresca sola cuando vence el TTL de 6 h.

Pendiente de decidir por el owner:
- Los commits de la API (`92c13d1`, `24e9d21`) son **locales**: la producción corre
  desde este working tree, pero no hay rama remota que los contenga.
- `rag.top_k` = 5: el nombre del abogado quedó fuera del top-5 en algunas preguntas.
