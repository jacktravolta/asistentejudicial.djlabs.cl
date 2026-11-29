# El chat logueado debe verse como el de invitado + header de sesión ordenado

## Objetivo

1. Que el chat del usuario **logueado** se vea igual que el chat de
   **invitado** (solo estilos: colores, píldora de saldo, radio del marco).
2. Que el botón de menú (burger) del header con **sesión iniciada** quede
   alineado a la **derecha**.
3. Que el banner de sesión del landing muestre **nombre y saldo** cuando hay
   sesión (hoy existe en el HTML pero ningún JS lo escribe → queda oculto con
   texto "…").

## Problema

1. **Estilos distintos.** Medición con CDP (2026-11-29):
   - Invitado: marco con radio 16px (`--radius-lg`), borde `--c-border`, y el
     badge de créditos de la barra del panel con fondo crema
     (`rgb(245,239,223)` = `--c-accent-soft`) y texto `rgb(111,90,46)`
     (`--c-accent-strong`), 11px/500.
   - Logueado: el widget agrega al contenedor `rounded-3xl` (24px),
     `border-slate-200/80` y `shadow-sm`, y el badge de saldo del chat usa
     `bg-emerald-50 text-emerald-700` (verde) → no coincide con el badge
     crema del chat de invitado.
   - Lo demás (burbujas, tipografía, input, botón de envío) ya es idéntico:
     el mismo widget y los mismos tokens (`--c-*`) en ambos superficies.
2. **Burger.** En el header autenticado (`tpl-app`, `index.html` 1556-1598) el
   `#app-menu-toggle` es el **primer** elemento del cluster derecho, así que
   queda a la izquierda del tema, la campana, el saldo y "Salir".
3. **Banner de sesión del landing.** `#landing-session-banner`,
   `#landing-session-name` y `#landing-session-balance` existen en `index.html`
   (350-354) y ningún JS los escribe.

## Por qué

Petición del owner (2026-11-29): "el chat del logeado es diferente en estilos
al chat de invitados, homologa el de logeados, debe quedar como el de
invitados, solo styles"; "burger del header alineado a la derecha con sesión
iniciada".

## Alcance

- `js/chat-widget.js`: badge de saldo del chat (verde → crema del tema, mismo
  tamaño que el badge del invitado) y clases del contenedor que agrega el
  widget (`rounded-3xl` → `rounded-2xl`, `border-slate-200/80` →
  `border-slate-200`).
- `index.html` (template `tpl-app`): posición del `#app-menu-toggle` (al
  final del cluster derecho).
- `js/app.js`: poblar `#landing-session-name` / `#landing-session-balance` y
  mostrar `#landing-session-banner` cuando hay sesión.
- **Fuera de alcance**: ancho del chat, estructura del panel flotante,
  contenido/copy, comportamiento del input (autofocus), los estilos del
  `embed/corporate-chat.js`, el TTS y el saldo de la API.

## Restricciones

- **Solo estilos**: no se cambia el comportamiento del chat (mismos mensajes,
  mismos botones, misma lógica de saldo).
- El panel de invitado ya neutraliza el marco del widget con
  `.visitor-chat-body.chat-widget { border: 0; border-radius: 0; box-shadow: none; }`
  → cambiar las clases del widget no altera el panel de invitado.
- No tocar la API en esta feature.
- Artefactos técnicos en inglés; copy en español neutro.

## Tarea

- [ ] T1 — Badge de saldo del chat con los tokens del tema (crema del
      invitado), en el widget compartido.
- [ ] T2 — Marco del contenedor del widget con radio 16px y el mismo borde
      que el panel de invitado.
- [ ] T3 — Burger del header autenticado al extremo derecho.
- [ ] T4 — Banner de sesión del landing con nombre + saldo.
- [ ] T5 — Verificación visual con capturas (invitado vs logueado, móvil con
      sesión) y `node --check` en los JS tocados.

## Criterios de aceptación

- La píldora de saldo del chat logueado usa el mismo fondo/texto/tamaño que
  la píldora de créditos del chat de invitado.
- El radio del marco del chat logueado es 16px (igual que el panel de
  invitado).
- Con sesión, el burger queda en el extremo derecho del header.
- Con sesión, el banner del landing muestra el nombre y el saldo real.

## Comprobaciones

- `node --check js/chat-widget.js` y `node --check js/app.js`.
- Capturas CDP (390×844 y 1440×900) de: chat de invitado, chat logueado,
  header con sesión en móvil, banner del landing con sesión.
- Comparación de estilos computados (radio, fondo, color, tipografía).

## Ruta y entrega

- Ruta: **delegated direct** (1 writer; 3 archivos no triviales).
- Commits work-unit en la rama actual, sin atribución IA, **push a `main`**
  (GitHub Pages) solo después de la verificación en el navegador.
