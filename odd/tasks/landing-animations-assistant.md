# Front: animaciones por sección en la landing + destaque del Asistente online

## Objetivo

Que cada sección de la landing de `asisjud.djlabs.cl` (`index.html`, bloque público) entre
con una animación al hacer scroll, y que el visitante entienda de inmediato que puede
consultar online a nuestro Asistente (el chat de visitante) desde la propia landing.

## Problema

1. **Landing plana.** Las secciones `#inicio`, `#resolvemos`, `#como-funciona`, `#en-imagenes`,
   `#funciones`, `#precios`, `#recargas`, `#testimonios`, `#privacidad`, el CTA final y
   `#contacto` aparecen de golpe, sin ninguna transición: el scroll se lee como una lista
   estática y nada guía la atención.
2. **El Asistente no se anuncia.** El chat de visitante solo se comunica con el launcher
   flotante de 60×60 px en la esquina inferior derecha (`#visitor-chat-launcher`). En móvil
   queda pegado al borde, compite con el resto de la interfaz y no comunica la idea
   "puedes consultarlo online ahora mismo".

## Por qué

El owner pidió explícitamente animaciones por sección y que se destaque la consulta online
al Asistente. La landing es la primera impresión del producto: hoy no comunica ni movimiento
ni la disponibilidad inmediata del asistente.

## Alcance

- `css/landing-animations.css` (nuevo): primitivas de entrada (`reveal`), stagger por
  `--reveal-delay`, keyframes del highlight del asistente y尊重 `prefers-reduced-motion`.
- `js/landing-animations.js` (nuevo): controlador con `IntersectionObserver` (fallback
  sin animaciones si no hay soporte o si el usuario pide movimiento reducido).
- `index.html`: marcado de los bloques animables de cada sección de la landing + CTA
  "Consultar online a nuestro Asistente" en el hero + badge destacado sobre el launcher.
- `js/visitor-chat-panel.js`: exportar una API pública para abrir el panel del asistente
  desde un CTA de la landing.

Fuera de alcance: la SPA logueada (plantillas `#app-header`, paneles), el chat con sesión,
la API (`api-independent`), los buscadores/RAG del chat y el menú burger de la app móvil
( bugs abiertos y tratados aparte).

## Restricciones

- CSP `script-src 'self'` (sin `unsafe-inline`): **todo JS nuevo va en archivo externo**.
  `style-src` sí permite `'unsafe-inline'`, pero el CSS nuevo va en archivo enlazado.
- No reconstruir `css/tailwind.css`: no hay `node_modules` en este entorno. El CSS nuevo
  es un archivo propio enlazado desde `index.html`.
- No tocar la API ni el repo `api-independent`. No cambiar de rama ni tocar trabajo ajeno.
- Copia de UI en español neutral; identificadores y comentarios de código en inglés.
- RDD apagado (global): checks ordinarios, sin ceremonia de revisión nativa.

## Ruta de implementación

| Tarea | Ruta | Evidencia del trigger |
|---|---|---|
| T1–T2 (CSS + controlador JS) | Delegated writer | 2+ archivos no triviales → writer único |
| T3 (marcado de secciones) | Delegated writer | mismo writer, mismo work unit |
| T4 (apertura del panel + CTA) | Delegated writer | mismo writer, lectura preparatoria de `visitor-chat-panel.js` |
| T5 (checks, commit, publicación) | Inline (parent) | verificación y commit bajo control del padre |

## Checklist

- [ ] T1 `css/landing-animations.css`: primitivas de entrada, stagger, reduced-motion, keyframes.
- [ ] T2 `js/landing-animations.js`: `IntersectionObserver` + fallback + marcado automático.
- [ ] T3 `index.html`: cada sección de la landing anima al entrar en viewport.
- [ ] T4 `index.html` + `js/visitor-chat-panel.js`: CTA del hero y badge que abren el asistente.
- [ ] T5 Checks (node --check, carga en navegador, consola sin errores) + commits work-unit.

## Criterios de aceptación

- Las 11 secciones públicas de la landing entran con una animación escalonada; nada queda
  invisible si el JS falla o si `prefers-reduced-motion: reduce` está activo.
- El hero y el badge ofrecen un CTA visible que abre el panel del Asistente en el mismo clic.
- Consola del navegador sin errores nuevos; el launcher existente sigue funcionando igual.
- Dos commits work-unit Conventional, sin atribución IA, publicados en `origin/main`
  (GitHub Pages) y verificados en `https://asisjud.djlabs.cl`.

## Checks aplicables

- `node --check js/landing-animations.js` (y el módulo tocado).
- Servidor estático local + carga de `index.html`: sin errores de consola; las secciones
  pasan de `opacity: 0` a visibles al hacer scroll.
- Verificación en producción tras publicar (build de GitHub Pages verde + navegador real).

## Entrega

- Estrategia: `exception-ok` (owner lo aprobó para este repositorio); sin PR.
- Work units: WU1 = motion layer + marcado; WU2 = highlight del asistente.
- Rama: `main` del front (rama publicada por GitHub Pages); no se cambia de rama por
  instrucción del owner.

## Progreso

- **T1–T4 completados** (`css/landing-animations.css`, `js/landing-animations.js`,
  marcado `data-animate` en las 11 secciones, CTA del hero, halo del launcher,
  `openVisitorChatPanel()` exportado).
- **T5 verificado** en Chrome headless (CDP), 42 checks, 0 fallos:
  - `reveal-ready` activo, 58 bloques, las 11 secciones animadas.
  - `#resolvemos` antes del scroll: `opacity 0` y delays escalonados; después del
    scroll: `opacity 1`, `transform: none`.
  - CTA → abre el panel (`hidden:false`), halo del launcher activo.
  - `prefers-reduced-motion: reduce` → sin `.reveal-ready`, 58/58 visibles, sin pulso.
  - Con sesión → `data-visitor-chat=unavailable`, CTA/launcher/hint ocultos y
    `openVisitorChatPanel()===false`; de vuelta a visitante → visibles y `true`.
  - Sin errores de consola nuevos (los de CORS de `127.0.0.1` son del baseline).
- **Producción** (`https://asisjud.djlabs.cl`, Chrome headless 390x844, sin sesión):
  58 bloques, 9 visibles con `opacity: 1` tras hacer scroll y el CTA abre el
  panel del chat (`panelOpen: true`). Sin errores de consola.
- Commits: `e49964a` (motion + highlight del asistente), publicado en `origin/main`.

## Próximo paso

Cerrado. Sin pendientes de esta feature.
