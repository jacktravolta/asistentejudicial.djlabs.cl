// Floating visitor chat panel (guest mode) — Asistente Judicial front.
//
// The panel hosts the SAME chat widget as the signed-in user, mounted in
// visitor mode. The server owns the credits: an anonymous visitor gets a
// courtesy allowance and, once it runs out, the server answers with its own
// hardcoded message (credits exhausted + appointment invitation + registration
// link). The front NEVER decides credits, NEVER polls for them and NEVER
// re-implements that text: the widget's own answer is the truth.
//
// Visibility rule (owner): the panel exists only for a visitor WITHOUT a
// session. app.js owns the session (getAuth().fetchMe()) and calls
// setVisitorChatSession(true|false) whenever it changes, so the panel
// follows every login/logout without a page reload.
//
// Collapsed by default (owner): a visitor lands on a ROUND LAUNCHER, not on
// the panel. The click that opens the panel is the user gesture the browser
// needs to speak the welcome: the widget mounts (and the greeting is
// rendered and spoken) inside that gesture. Minimizing collapses the panel
// back to the launcher; the widget stays mounted, so the conversation
// survives the collapse.
//
// No build step: the panel's own CSS lives in a small <style> block in
// index.html and uses the site's design tokens, so it follows the theme.

import { apiUrl } from './api-base.js';
import { resolveHeart } from './heart.js?v=1';
import { ensureSiteRag } from './site-rag-bootstrap.js?v=1';

const PANEL_ID = 'visitor-chat-panel';
const LAUNCHER_ID = 'visitor-chat-launcher';
const HINT_ID = 'visitor-chat-hint';
const AVAILABILITY_ATTRIBUTE = 'data-visitor-chat';
const BODY_ID = 'visitor-chat-body';
const CREDITS_ID = 'visitor-chat-credits';
const STATUS_ID = 'visitor-chat-status';
const LIVE_ID = 'visitor-chat-live';
const MINIMIZE_ID = 'visitor-chat-minimize';
const MAXIMIZE_ID = 'visitor-chat-maximize';
const CLEAR_THREAD_ID = 'visitor-chat-clear';
const RESIZE_ID = 'visitor-chat-resize';

// Upper bound for the wait of the first message while the shared site
// knowledge is prepared. The crawl is bounded on the server; this only
// protects the visitor from an endless wait.
const SITE_KNOWLEDGE_TIMEOUT_MS = 20000;

const ICON_MINIMIZE = 'visitor-chat-icon-minimize';
const ICON_RESTORE = 'visitor-chat-icon-restore';
const ICON_MAXIMIZE = 'visitor-chat-icon-maximize';
const ICON_UNMAXIMIZE = 'visitor-chat-icon-unmaximize';

// The greeting the widget renders when it mounts. It never promises courtesy
// credits: the credit badge (setCredits) is the single source of truth for the
// visitor's remaining balance, and it can legitimately read "Sin créditos de
// cortesía hoy". The welcome message stays neutral so it never contradicts the
// badge.
const WELCOME_MESSAGE =
  'Hola. Cuéntame tu consulta legal aquí. Si prefieres, también puedo ayudarte a dejar tus datos para agendar una reunión con el abogado de Fenix Legal.';

// Voice preferences owned by chat-widget.js (same storage keys): the master
// gate and the auto-read gate. The panel reads them so the greeting stays
// silent for a visitor who turned the voice off.
const VOICE_ENABLED_KEY = 'aj:tts_enabled';
const VOICE_AUTO_KEY = 'aj:tts_auto';

// Sensible bounds for the drag handle: the panel stays usable and never
// grows past the viewport.
const MIN_WIDTH = 320;
const MIN_HEIGHT = 360;
const MAX_WIDTH = 760;
const MAX_HEIGHT = 900;
const KEYBOARD_STEP = 24;

const OFFLINE_MESSAGE = 'No tenemos conexión en este momento. Cuando vuelvas a estar en línea, podrás escribir tu consulta.';
const SERVICE_ERROR_MESSAGE = 'No pudimos conectar con el servidor en este momento. Puedes intentarlo de nuevo en un momento.';
const MOUNT_ERROR_MESSAGE = 'No pudimos cargar el chat en este momento. Puedes intentarlo de nuevo en un momento.';

// The widget keeps the conversation it is continuing in sessionStorage, bound
// to the current user. A guest has no user, so the widget would clear the
// pointer the signed-in chat uses. The panel keeps that pointer aside and
// puts it back: the guest surface never touches the signed-in chat state.
const CONVERSATION_KEY = 'chat_conversation_id';
const CONVERSATION_OWNER_KEY = 'chat_conversation_user';

let nodes = null;
let widget = null;
let mountPromise = null;
let mountGeneration = 0;
let listObserver = null;
let signedIn = null;
let previousFocus = null;
let lastSize = null;
let conversationSnapshot = null;
let welcomeSpoken = false;
let siteKnowledgeRequested = false;
let siteKnowledgePromise = null;
// The heart this panel talks to. It names the guest thread stored in this
// browser, so the erase button removes exactly the thread that was written.
let guestHeart = '';
let statusTimer = null;

/**
 * Reads the conversation pointer the signed-in chat uses.
 *
 * @returns {{ id: string|null, owner: string|null }|null}
 */
function snapshotConversation() {
  try {
    return {
      id: sessionStorage.getItem(CONVERSATION_KEY),
      owner: sessionStorage.getItem(CONVERSATION_OWNER_KEY),
    };
  } catch (_) {
    return null; // storage blocked: nothing to protect
  }
}

/**
 * Puts the signed-in chat's conversation pointer back where it was.
 */
function restoreConversation() {
  const snapshot = conversationSnapshot;
  if (!snapshot) {
    return;
  }
  try {
    if (snapshot.id) {
      sessionStorage.setItem(CONVERSATION_KEY, snapshot.id);
    } else {
      sessionStorage.removeItem(CONVERSATION_KEY);
    }
    if (snapshot.owner) {
      sessionStorage.setItem(CONVERSATION_OWNER_KEY, snapshot.owner);
    } else {
      sessionStorage.removeItem(CONVERSATION_OWNER_KEY);
    }
  } catch (_) { /* storage blocked: not critical */ }
}

function byId(id) {
  return document.getElementById(id);
}

function clamp(value, min, max) {
  if (max < min) {
    return min;
  }
  return Math.min(Math.max(value, min), max);
}

/**
 * Collects the panel nodes once and wires its controls.
 *
 * @returns {object|null} The panel references, or null when the page has no
 *   panel markup (the module is harmless on any other page).
 */
function panelNodes() {
  if (nodes) {
    return nodes;
  }

  const root = byId(PANEL_ID);
  if (!root) {
    return null;
  }

  nodes = {
    root,
    launcher: byId(LAUNCHER_ID),
    body: byId(BODY_ID),
    credits: byId(CREDITS_ID),
    status: byId(STATUS_ID),
    live: byId(LIVE_ID),
    minimize: byId(MINIMIZE_ID),
    maximize: byId(MAXIMIZE_ID),
    clear: byId(CLEAR_THREAD_ID),
    resize: byId(RESIZE_ID),
  };

  if (!nodes.body) {
    nodes = null;
    return null;
  }

  wireControls();
  return nodes;
}

function wireControls() {
  const panel = nodes;

  // The launcher opens the panel. It is a real <button>: the keyboard
  // works, and the click is the user gesture the browser needs to speak
  // the welcome.
  if (panel.launcher) {
    panel.launcher.addEventListener('click', () => {
      openPanel();
    });
  }

  if (panel.minimize) {
    // Minimizing collapses the panel back to the round launcher (the
    // widget stays mounted: the conversation is not lost).
    panel.minimize.addEventListener('click', () => {
      collapsePanel();
    });
  }

  if (panel.maximize) {
    panel.maximize.addEventListener('click', toggleMaximize);
  }

  if (panel.clear) {
    // Erase the conversation: the thread stored in this browser, the
    // widget's history and the rendered bubbles. The welcome stays.
    panel.clear.addEventListener('click', () => {
      void clearGuestConversation();
    });
  }

  if (panel.resize) {
    panel.resize.addEventListener('pointerdown', startResize);
    panel.resize.addEventListener('keydown', resizeWithKeyboard);
  }

  // Esc minimizes the panel when the focus is inside it.
  panel.root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (isModalOpen()) {
        return; // the widget's own overlay owns the key
      }
      event.stopPropagation();
      collapsePanel();
    }
  });

  // Esc also works when the focus is elsewhere on the page, unless a modal
  // dialog (the widget's own overlays) is open: that dialog owns the key.
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) {
      return;
    }
    const panel = nodes;
    if (!panel || panel.root.hidden || panel.root.classList.contains('is-minimized')) {
      return;
    }
    if (isModalOpen()) {
      return;
    }
    const active = document.activeElement;
    if (active && active.closest && active.closest('[role="dialog"][aria-modal="true"]')) {
      return;
    }
    collapsePanel();
  });

  // The registration link of the exhausted message opens the site's own
  // registration section instead of navigating away from the page.
  panel.body.addEventListener('click', (event) => {
    const anchor = event.target && event.target.closest ? event.target.closest('a[href]') : null;
    if (!anchor) {
      return;
    }
    const href = anchor.getAttribute('href') || '';
    if (href.indexOf('#login-section') === -1) {
      return;
    }
    let url;
    try {
      url = new URL(href, window.location.href);
    } catch (_) {
      return;
    }
    if (url.origin !== window.location.origin) {
      return; // another site: the browser opens it normally
    }
    event.preventDefault();
    openRegistration();
  });

  window.addEventListener('offline', () => showStatus(OFFLINE_MESSAGE));
  window.addEventListener('online', () => showStatus(''));
}

/**
 * True when a modal overlay inside the panel (the widget's video/attachment
 * overlays) is open. Those overlays own the Esc key.
 *
 * @returns {boolean}
 */
function isModalOpen() {
  const panel = nodes;
  if (!panel) {
    return false;
  }
  const dialogs = panel.root.querySelectorAll('[role="dialog"][aria-modal="true"]');
  for (const dialog of dialogs) {
    if (dialog.closest('.hidden')) {
      continue;
    }
    if (dialog.offsetParent === null) {
      continue;
    }
    return true;
  }
  return false;
}

/**
 * Opens the panel: the visitor clicked the round launcher.
 *
 * The widget is mounted HERE, inside the click gesture: the welcome
 * message is rendered (and spoken) while the browser still accepts the
 * user activation that opened the panel.
 */
function openPanel() {
  const panel = panelNodes();
  if (!panel) {
    return;
  }

  const active = document.activeElement;
  if (active && active !== document.body && !panel.root.contains(active)) {
    previousFocus = active;
  }

  panel.root.hidden = false;
  panel.root.classList.remove('is-minimized');
  restoreSize();
  hideLauncher();
  updateControlLabels();

  // First open of the guest chat: ask the API to make sure the SHARED site
  // knowledge exists in the RAG (one global source per heart). It starts
  // here, before the widget, so the first question can wait for it.
  if (!siteKnowledgeRequested) {
    siteKnowledgeRequested = true;
    siteKnowledgePromise = ensureSiteRag();
  }

  void mountWidget().then(() => {
    focusInput();
    // The visitor allowance is read with the heart the chat declares (the one
    // that goes into the request body), so the counter and the chat always
    // talk to the same installation.
    void loadCourtesyCredits();
  });
  void checkService();

  speakWelcome();
}

/**
 * Holds the FIRST message until the shared site knowledge is ready.
 *
 * The owner asked for the site to be in the RAG before the visitor's first
 * question. The crawl takes a few seconds, so the message waits for it
 * instead of answering without the site's own content. A failed wait never
 * blocks the visitor: the message goes out anyway.
 *
 * @returns {Promise<void>}
 */
function waitForSiteKnowledge() {
  if (!siteKnowledgePromise) {
    return Promise.resolve();
  }

  const ceiling = new Promise((resolve) => {
    window.setTimeout(resolve, SITE_KNOWLEDGE_TIMEOUT_MS);
  });

  return Promise.race([siteKnowledgePromise.catch(() => {}), ceiling]);
}

/**
 * Checks that the service answers before the visitor writes anything: a
 * silent failure is not acceptable, the panel says what is happening.
 *
 * @returns {Promise<void>}
 */
async function checkService() {
  try {
    const response = await fetch(apiUrl('/ui-settings'), {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      showStatus(SERVICE_ERROR_MESSAGE);
      return;
    }
    showStatus('');
  } catch (_) {
    showStatus(navigator.onLine === false ? OFFLINE_MESSAGE : SERVICE_ERROR_MESSAGE);
  }
}

/**
 * Shows or hides the short hint that sits next to the launcher: the hint
 * belongs to the launcher, so the two always appear and disappear together.
 *
 * @param {boolean} visible
 */
function setHintVisible(visible) {
  const hint = byId(HINT_ID);
  if (hint) {
    hint.hidden = !visible;
  }
}

/**
 * Mirrors the availability of the visitor chat on the root element.
 *
 * The chat surface only exists for a visitor WITHOUT a session, so the
 * landing hides its own assistant CTAs in the same situations and both
 * surfaces always agree.
 */
function syncAvailability() {
  const available = signedIn !== true && !!panelNodes();
  document.documentElement.setAttribute(
    AVAILABILITY_ATTRIBUTE,
    available ? 'available' : 'unavailable'
  );
}

/**
 * Hides the whole chat surface (panel AND launcher): the visitor has a
 * session, so the guest chat must not be on screen.
 */
function hidePanel() {
  const panel = panelNodes();
  if (!panel) {
    return;
  }
  panel.root.hidden = true;
  panel.root.classList.remove('is-maximized', 'is-minimized');
  panel.root.style.width = '';
  panel.root.style.height = '';
  if (panel.launcher) {
    panel.launcher.hidden = true;
    panel.launcher.setAttribute('aria-expanded', 'false');
  }
  setHintVisible(false);
  updateControlLabels();
}

/**
 * Shows the round launcher: the collapsed state of the chat.
 */
function showLauncher() {
  const panel = panelNodes();
  if (!panel || !panel.launcher) {
    return;
  }
  panel.launcher.hidden = false;
  panel.launcher.setAttribute('aria-expanded', 'false');
  setHintVisible(true);
}

/**
 * Hides the round launcher: the panel took its place.
 */
function hideLauncher() {
  const panel = panelNodes();
  if (!panel || !panel.launcher) {
    return;
  }
  panel.launcher.hidden = true;
  panel.launcher.setAttribute('aria-expanded', 'true');
  setHintVisible(false);
}

/**
 * Destroys the widget instance: the guest conversation never survives a
 * session, and a signed-in person must not see a guest chat.
 */
function destroyWidget() {
  // Any mount still in flight is now stale: it must not attach a widget to
  // a panel that was destroyed meanwhile.
  mountGeneration += 1;
  restoreConversation();
  if (listObserver) {
    listObserver.disconnect();
    listObserver = null;
  }
  if (widget && typeof widget.destroy === 'function') {
    try {
      widget.destroy();
    } catch (_) { /* the container is emptied anyway */ }
  }
  widget = null;
  mountPromise = null;
  welcomeSpoken = false;
  if (nodes && nodes.body) {
    nodes.body.replaceChildren();
  }
  if (nodes && nodes.credits) {
    nodes.credits.textContent = 'Créditos de cortesía';
    nodes.credits.classList.remove('is-empty');
  }
}

/**
 * Mounts the existing chat widget in visitor mode.
 *
 * The widget sends the question, the heart and the credits are decided by
 * the server; the remaining allowance arrives through onBalanceChange.
 *
 * @returns {Promise<object|null>}
 */
function mountWidget() {
  if (widget) {
    return Promise.resolve(widget);
  }
  if (mountPromise) {
    return mountPromise;
  }

  const panel = panelNodes();
  if (!panel) {
    return Promise.resolve(null);
  }

  const generation = ++mountGeneration;

  mountPromise = Promise.all([
    import('./chat-widget.js?v=15'),
    resolveHeart(),
  ])
    .then(([mod, resolvedHeart]) => {
      // The heart THIS front declares ('asisjud' in wallet-heart.js). The
      // theme endpoint reports the INSTALL heart ('default' in a multi-heart
      // API), and the request BODY wins over the X-Heart-Id header: sending
      // the install heart would make the chat read another heart's RAG and
      // debit another heart's wallet.
      const heart = window.WALLET_HEART || resolvedHeart;
      guestHeart = heart;

      if (signedIn === true || generation !== mountGeneration) {
        // A session appeared while the module was loading (or the panel was
        // destroyed meanwhile): the guest panel must not be mounted.
        return null;
      }

      panel.body.replaceChildren();
      // Keep the signed-in chat's conversation pointer aside while the guest
      // widget mounts: a guest has no user, so the widget would drop it.
      conversationSnapshot = snapshotConversation();
      widget = mod.mountChat(panel.body, {
        title: 'Consultas legales',
        placeholder: 'Escribe tu consulta…',
        welcomeMessage: WELCOME_MESSAGE,
        // This surface is the VISITOR surface: the turn is sent as an
        // anonymous guest (courtesy credits, shared RAG, no stored
        // conversation) even when the browser carries a session cookie.
        guest: true,
        // The server owns the allowance: the widget reports what is left.
        onBalanceChange: (balance) => setCredits(balance),
        extraBody: { heart },
        // The first question waits for the shared site knowledge.
        beforeSend: waitForSiteKnowledge,
      });

      prepareGuestWidget(panel);
      restoreConversation();
      return widget;
    })
    .catch((error) => {
      console.error('[visitor-chat] Failed to mount the chat widget:', error);
      mountPromise = null;
      showStatus(MOUNT_ERROR_MESSAGE);
      return null;
    });

  return mountPromise;
}

/**
 * Guest-mode adjustments on the mounted widget:
 *   - no document upload (a visitor has no documents: the flow stays text
 *     only, exactly like the server side, which ignores guest attachments);
 *   - an aria-live region for the incoming answers.
 *
 * @param {object} panel
 */
function prepareGuestWidget(panel) {
  const attach = panel.body.querySelector('button[aria-label="Adjuntar documento"]');
  if (attach) {
    attach.remove();
  }

  const list = panel.body.querySelector('.chat-messages');
  if (!list || typeof MutationObserver !== 'function') {
    return;
  }

  listObserver = new MutationObserver((records) => {
    // Every turn of the guest widget rewrites the conversation pointer: the
    // signed-in one is restored right after, so both surfaces can live in
    // the same tab.
    restoreConversation();

    for (const record of records) {
      for (const node of record.addedNodes) {
        if (!node || node.nodeType !== 1) {
          continue;
        }
        const text = node.dataset ? node.dataset.messageText || '' : '';
        const bubble = node.querySelector ? node.querySelector('.bubble-assistant') : null;
        if (bubble && text) {
          announce(text);
        }
      }
    }
  });
  listObserver.observe(list, { childList: true });
}

/**
 * Announces an incoming answer in the panel's live region.
 *
 * @param {string} text
 */
function announce(text) {
  const panel = panelNodes();
  if (!panel || !panel.live) {
    return;
  }
  const message = String(text).slice(0, 800);
  // Clearing first makes two identical answers announce twice.
  panel.live.textContent = '';
  window.setTimeout(() => {
    panel.live.textContent = message;
  }, 30);
}

/**
 * Shows the remaining visitor allowance. A failed or undefined balance is
 * never rendered: the counter simply keeps its previous value.
 *
 * @param {number} balance
 */
function setCredits(balance) {
  const panel = panelNodes();
  if (!panel || !panel.credits) {
    return;
  }
  if (typeof balance !== 'number' || !isFinite(balance)) {
    return;
  }
  const remaining = Math.max(0, Math.round(balance));
  panel.credits.textContent = remaining === 0
    ? 'Sin créditos de cortesía hoy'
    : remaining === 1 ? 'Queda 1 crédito' : 'Quedan ' + remaining + ' créditos';
  panel.credits.title = 'Créditos de cortesía que te quedan en este chat';
  panel.credits.classList.toggle('is-empty', remaining <= 0);
}

/**
 * Reads the visitor's courtesy allowance from the API.
 *
 * The server owns the number: the badge is painted only with what the server
 * reports, and only for the heart THIS panel declares (the same one the chat
 * sends in its body). A failed request, an allowance that is not enabled, a
 * missing heart or a missing number leave the badge exactly as it is: no
 * made-up number, no broken panel, nothing logged.
 *
 * @returns {Promise<void>}
 */
async function loadCourtesyCredits() {
  const heart = guestHeart;
  if (!heart) {
    return; // no declared heart: the request must not guess one
  }

  try {
    const response = await fetch(apiUrl('/chat/courtesy-credits?heart=' + encodeURIComponent(heart)), {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      return;
    }
    const payload = await response.json().catch(() => null);
    const data = payload && payload.success && payload.data ? payload.data : null;
    if (!data || data.enabled !== true) {
      return; // no allowance today: the badge keeps its neutral copy
    }
    if (typeof data.remaining !== 'number' || !isFinite(data.remaining)) {
      return;
    }
    if (signedIn === true) {
      return; // the visitor became a signed-in user meanwhile
    }
    setCredits(data.remaining);
  } catch (_) {
    // The panel keeps working without the counter.
  }
}

/**
 * Shows (or clears) the panel's honest status line.
 *
 * @param {string} message
 */
function showStatus(message) {
  const panel = panelNodes();
  if (!panel || !panel.status) {
    return;
  }
  panel.status.textContent = message || '';
}

/**
 * Shows a short confirmation and clears it afterwards, so the line goes
 * back to its quiet state.
 *
 * @param {string} message
 */
function flashStatus(message) {
  showStatus(message);
  if (statusTimer) {
    window.clearTimeout(statusTimer);
  }
  statusTimer = window.setTimeout(() => {
    statusTimer = null;
    showStatus('');
  }, 4000);
}

/**
 * Erases the visitor's conversation.
 *
 * Three things go away: the thread stored in this browser, the widget's
 * in-memory history and the rendered bubbles (the welcome stays). The
 * visitor can keep chatting normally right after: no stale history travels
 * with the next question.
 *
 * Safe before the widget is mounted: the stored thread is removed through
 * the widget module's helper in any case.
 */
async function clearGuestConversation() {
  const heart = guestHeart || window.WALLET_HEART || await resolveHeart();
  guestHeart = heart;

  // The widget clears its own history and its bubbles.
  if (widget && typeof widget.clearThread === 'function') {
    try {
      widget.clearThread();
    } catch (error) {
      console.error('[visitor-chat] Failed to clear the conversation:', error);
    }
  }

  // The stored copy is removed even when there is no widget (or when the
  // widget is not the one that wrote it).
  try {
    const mod = await import('./chat-widget.js?v=15');
    mod.clearGuestThread(heart);
  } catch (error) {
    console.error('[visitor-chat] Failed to remove the stored conversation:', error);
  }

  flashStatus('Conversación borrada.');
}

function focusInput() {
  const panel = panelNodes();
  if (!panel || !panel.body) {
    return;
  }
  const input = panel.body.querySelector('textarea');
  if (!input) {
    return;
  }
  try {
    input.focus({ preventScroll: true });
  } catch (_) {
    input.focus();
  }
}

/**
 * Speaks the welcome the first time the panel opens.
 *
 * The browser only lets the page speak after a user gesture, and the click
 * on the launcher IS that gesture: the greeting is spoken from the click
 * handler, not from the page load. The visitor's own voice preferences
 * (owned by chat-widget.js) are respected.
 */
function speakWelcome() {
  if (welcomeSpoken) {
    return;
  }
  welcomeSpoken = true;

  if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance !== 'function') {
    return;
  }
  if (!voiceAllowed()) {
    return;
  }

  try {
    const utter = new SpeechSynthesisUtterance(WELCOME_MESSAGE);
    utter.lang = 'es-CL';
    const voice = pickSpanishVoice();
    if (voice) {
      utter.voice = voice;
    }
    utter.rate = 1;
    utter.pitch = 1;
    utter.volume = 1;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utter);
  } catch (_) {
    // A browser without voices is not an error: the text is on screen anyway.
  }
}

/**
 * True when the visitor left the voice enabled. Same preferences as
 * chat-widget.js: the master gate and the auto-read gate.
 *
 * @returns {boolean}
 */
function voiceAllowed() {
  try {
    if (localStorage.getItem(VOICE_ENABLED_KEY) === '0') {
      return false;
    }
    if (localStorage.getItem(VOICE_AUTO_KEY) === '0') {
      return false;
    }
  } catch (_) {
    // Storage blocked: the voice stays on (same default as chat-widget.js).
  }
  return true;
}

/**
 * Picks a Spanish voice for the greeting.
 *
 * @returns {SpeechSynthesisVoice|null}
 */
function pickSpanishVoice() {
  try {
    const voices = window.speechSynthesis.getVoices() || [];
    const spanish = voices.filter((voice) => voice && /^es\b/i.test(voice.lang || ''));
    return spanish.find((voice) => /^es-CL/i.test(voice.lang || '')) || spanish[0] || null;
  } catch (_) {
    return null;
  }
}

/**
 * Collapses the panel back to the round launcher.
 *
 * The widget stays mounted inside the hidden panel: the conversation
 * survives the collapse and comes back with the same size.
 */
function collapsePanel() {
  const panel = panelNodes();
  if (!panel) {
    return;
  }

  const wasOpen = !panel.root.hidden;
  if (wasOpen) {
    // The size the visitor chose is kept for the next restore.
    const rect = panel.root.getBoundingClientRect();
    lastSize = {
      width: rect.width,
      height: rect.height,
      maximized: panel.root.classList.contains('is-maximized'),
    };
  }

  panel.root.hidden = true;
  panel.root.classList.add('is-minimized');
  panel.root.classList.remove('is-maximized');
  showLauncher();
  updateControlLabels();

  if (!wasOpen) {
    return; // nothing was open: the page load must not steal the focus
  }

  // The focus follows the panel: the launcher is the control that re-opens
  // it (a hidden panel must not keep the focus).
  const target = panel.launcher
    || (previousFocus && document.contains(previousFocus) ? previousFocus : panel.minimize);
  if (target && typeof target.focus === 'function') {
    try {
      target.focus({ preventScroll: true });
    } catch (_) {
      target.focus();
    }
  }
}

/**
 * Restores the size the panel had when it was collapsed.
 */
function restoreSize() {
  const panel = panelNodes();
  if (!panel || !lastSize) {
    return;
  }
  if (lastSize.maximized) {
    panel.root.classList.add('is-maximized');
    panel.root.style.width = '';
    panel.root.style.height = '';
    return;
  }
  panel.root.classList.remove('is-maximized');
  panel.root.style.width = lastSize.width + 'px';
  panel.root.style.height = lastSize.height + 'px';
}

function toggleMaximize() {
  const panel = panelNodes();
  if (!panel || panel.root.classList.contains('is-minimized')) {
    return;
  }
  const maximized = !panel.root.classList.contains('is-maximized');
  panel.root.classList.toggle('is-maximized', maximized);
  if (maximized) {
    panel.root.style.width = '';
    panel.root.style.height = '';
  }
  updateControlLabels();
  focusInput();
}

/**
 * Keeps the control buttons honest: the label always says what the button
 * does right now.
 */
function updateControlLabels() {
  const panel = panelNodes();
  if (!panel) {
    return;
  }
  const minimized = panel.root.classList.contains('is-minimized');
  const maximized = panel.root.classList.contains('is-maximized');

  if (panel.minimize) {
    const label = minimized ? 'Volver a abrir el chat de consultas' : 'Minimizar el chat de consultas';
    panel.minimize.setAttribute('aria-label', label);
    panel.minimize.setAttribute('title', label);
    toggleIcon(ICON_MINIMIZE, !minimized);
    toggleIcon(ICON_RESTORE, minimized);
  }

  if (panel.maximize) {
    const label = maximized ? 'Restaurar el tamaño del chat de consultas' : 'Maximizar el chat de consultas';
    panel.maximize.setAttribute('aria-label', label);
    panel.maximize.setAttribute('title', label);
    toggleIcon(ICON_MAXIMIZE, !maximized);
    toggleIcon(ICON_UNMAXIMIZE, maximized);
  }
}

function toggleIcon(id, visible) {
  const icon = byId(id);
  if (icon) {
    icon.classList.toggle('is-off', !visible);
  }
}

/**
 * Starts a resize drag. Pointer events cover mouse AND touch; the handle
 * sits on the bottom-left corner because the panel is anchored bottom-right.
 *
 * @param {PointerEvent} event
 */
function startResize(event) {
  const panel = panelNodes();
  if (!panel || !panel.resize) {
    return;
  }
  if (typeof event.button === 'number' && event.button !== 0) {
    return;
  }

  // Leaving the maximized state first: the drag always starts from the
  // size the panel actually shows.
  panel.root.classList.remove('is-maximized');

  const rect = panel.root.getBoundingClientRect();
  const startX = event.clientX;
  const startY = event.clientY;
  const startWidth = rect.width;
  const startHeight = rect.height;

  panel.root.style.width = startWidth + 'px';
  panel.root.style.height = startHeight + 'px';

  const handle = panel.resize;
  try {
    handle.setPointerCapture(event.pointerId);
  } catch (_) { /* capture is a bonus, not a requirement */ }

  const onMove = (moveEvent) => {
    const width = startWidth + (startX - moveEvent.clientX);
    const height = startHeight + (startY - moveEvent.clientY);
    applySize(width, height);
  };

  const onEnd = (upEvent) => {
    handle.removeEventListener('pointermove', onMove);
    handle.removeEventListener('pointerup', onEnd);
    handle.removeEventListener('pointercancel', onEnd);
    try {
      handle.releasePointerCapture(upEvent.pointerId);
    } catch (_) { /* the pointer was already released */ }
  };

  handle.addEventListener('pointermove', onMove);
  handle.addEventListener('pointerup', onEnd);
  handle.addEventListener('pointercancel', onEnd);

  event.preventDefault();
}

/**
 * Keyboard resize: the handle is focusable and the arrow keys grow or
 * shrink the panel.
 *
 * @param {KeyboardEvent} event
 */
function resizeWithKeyboard(event) {
  const panel = panelNodes();
  if (!panel || !panel.resize) {
    return;
  }
  const rect = panel.root.getBoundingClientRect();
  let width = rect.width;
  let height = rect.height;

  switch (event.key) {
    case 'ArrowLeft': width -= KEYBOARD_STEP; break;
    case 'ArrowRight': width += KEYBOARD_STEP; break;
    case 'ArrowUp': height -= KEYBOARD_STEP; break;
    case 'ArrowDown': height += KEYBOARD_STEP; break;
    default: return;
  }

  event.preventDefault();
  panel.root.classList.remove('is-maximized');
  applySize(width, height);
}

/**
 * Applies a size, always inside the allowed bounds.
 *
 * @param {number} width
 * @param {number} height
 */
function applySize(width, height) {
  const panel = panelNodes();
  if (!panel) {
    return;
  }
  const maxWidth = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, window.innerWidth - 16));
  const maxHeight = Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, window.innerHeight - 16));
  const nextWidth = clamp(Math.round(width), MIN_WIDTH, maxWidth);
  const nextHeight = clamp(Math.round(height), MIN_HEIGHT, maxHeight);

  panel.root.style.width = nextWidth + 'px';
  panel.root.style.height = nextHeight + 'px';

  if (panel.resize) {
    panel.resize.setAttribute('aria-valuenow', String(nextWidth));
    panel.resize.setAttribute('aria-valuemin', String(MIN_WIDTH));
    panel.resize.setAttribute('aria-valuemax', String(maxWidth));
  }
}

/**
 * Opens the site's registration section (the link carried by the exhausted
 * message) without leaving the page.
 */
function openRegistration() {
  // The panel steps aside first: the visitor is going to the registration
  // form, and the focus must land there (not on the panel).
  collapsePanel();

  const section = byId('login-section');
  if (!section) {
    return;
  }
  section.scrollIntoView({ behavior: 'smooth', block: 'start' });

  // The invitation is to register: show the registration tab when there
  // is one.
  const registerTab = byId('tab-register');
  if (registerTab) {
    registerTab.click();
  }

  const inputs = section.querySelectorAll('input');
  for (const input of inputs) {
    if (input.offsetParent === null) {
      continue; // hidden by the other tab
    }
    try {
      input.focus({ preventScroll: true });
    } catch (_) {
      input.focus();
    }
    break;
  }
}

/**
 * Wires the panel markup. Safe to call more than once.
 */
export function initVisitorChatPanel() {
  const panel = panelNodes();
  if (!panel) {
    document.documentElement.setAttribute(AVAILABILITY_ATTRIBUTE, 'unavailable');
    return;
  }
  syncAvailability();
  updateControlLabels();
}

/**
 * Tells the panel which mode it is in.
 *
 * @param {boolean} hasSession  true when the person is signed in.
 */
export function setVisitorChatSession(hasSession) {
  const next = Boolean(hasSession);
  if (signedIn === next) {
    syncAvailability();
    return;
  }
  signedIn = next;
  syncAvailability();

  if (next) {
    destroyWidget();
    hidePanel();
    return;
  }
  // A visitor starts with the panel COLLAPSED: only the round launcher is
  // on screen, and the click that opens it is the user gesture the browser
  // needs to speak the welcome.
  collapsePanel();
}

/**
 * True when the panel is on screen for a visitor.
 *
 * @returns {boolean}
 */
export function isVisitorChatPanelVisible() {
  const panel = panelNodes();
  return !!panel && !panel.root.hidden;
}

/**
 * True when the visitor chat can be opened for this person (no session).
 *
 * @returns {boolean}
 */
export function isVisitorChatAvailable() {
  return signedIn !== true && !!panelNodes();
}

/**
 * Opens the visitor chat panel (guest mode) for a landing CTA.
 *
 * The panel is already mounted when it was minimized before, so opening it
 * again never loses the conversation.
 *
 * @returns {boolean} true when the panel was opened, false when the visitor
 *   chat is not available (there is a session, or the page has no panel).
 */
export function openVisitorChatPanel() {
  const panel = panelNodes();
  if (!panel || signedIn === true) {
    return false;
  }
  openPanel();
  return true;
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initVisitorChatPanel, { once: true });
} else {
  initVisitorChatPanel();
}
