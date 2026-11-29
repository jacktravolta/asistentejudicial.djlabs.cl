// Landing motion controller.
//
// Two jobs:
//   1. Reveal the landing blocks as they scroll into view (fade + rise),
//      with a stagger computed per section.
//   2. Wire the "consult the Asistente" CTAs to the visitor chat panel.
//
// Progressive enhancement: the controller owns the hidden state of the
// animated blocks (the .reveal-ready class on <html>). If this script never
// runs, the landing stays fully visible. Same when the browser has no
// IntersectionObserver or the person asked for reduced motion.

const REVEAL_SELECTOR = '[data-animate]';
const READY_CLASS = 'reveal-ready';
const VISIBLE_CLASS = 'is-visible';
const MOTION_QUERY = '(prefers-reduced-motion: reduce)';
const STAGGER_STEP_MS = 70;
const STAGGER_MAX_MS = 600;
const LAUNCHER_ID = 'visitor-chat-launcher';

let observer = null;
let chatModulePromise = null;

/**
 * Every animated block of the landing.
 *
 * @returns {Element[]}
 */
function revealTargets() {
  return Array.prototype.slice.call(document.querySelectorAll(REVEAL_SELECTOR));
}

/**
 * True when the person asked the system for reduced motion.
 *
 * @returns {boolean}
 */
function prefersReducedMotion() {
  if (typeof window.matchMedia !== 'function') {
    return false;
  }
  return window.matchMedia(MOTION_QUERY).matches;
}

/**
 * Assigns the stagger delay per section: the n-th block of a section waits
 * n * 70ms. An explicit inline --reveal-delay always wins.
 *
 * @param {Element[]} elements
 */
function applyStagger(elements) {
  const groups = new Map();

  for (const element of elements) {
    const group = element.closest('section') || document.body;
    if (!groups.has(group)) {
      groups.set(group, []);
    }
    groups.get(group).push(element);
  }

  for (const group of groups.values()) {
    group.forEach((element, index) => {
      if (element.style.getPropertyValue('--reveal-delay')) {
        return; // the author set the delay by hand
      }
      const delay = Math.min(index * STAGGER_STEP_MS, STAGGER_MAX_MS);
      element.style.setProperty('--reveal-delay', delay + 'ms');
    });
  }
}

/**
 * Shows every animated block at once (no motion).
 *
 * @param {Element[]} elements
 */
function revealAll(elements) {
  for (const element of elements) {
    element.classList.add(VISIBLE_CLASS);
  }
}

/**
 * Wires the scroll reveals.
 */
function initReveal() {
  const elements = revealTargets();
  if (!elements.length) {
    return;
  }

  const motion = typeof window.matchMedia === 'function'
    ? window.matchMedia(MOTION_QUERY)
    : null;

  if (!motion || motion.matches || typeof window.IntersectionObserver !== 'function') {
    // No animation available: everything is visible right away.
    revealAll(elements);
    return;
  }

  applyStagger(elements);
  document.documentElement.classList.add(READY_CLASS);

  try {
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) {
          continue;
        }
        entry.target.classList.add(VISIBLE_CLASS);
        observer.unobserve(entry.target);
      }
    }, { rootMargin: '0px 0px -8% 0px', threshold: 0.15 });

    for (const element of elements) {
      observer.observe(element);
    }
  } catch (error) {
    // The observer failed: the landing must not stay invisible.
    observer = null;
    document.documentElement.classList.remove(READY_CLASS);
    revealAll(elements);
    return;
  }

  // The person changed their mind mid-visit: no more motion, no more
  // hidden blocks.
  const onMotionChange = (event) => {
    if (!event.matches) {
      return;
    }
    revealAll(elements);
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    document.documentElement.classList.remove(READY_CLASS);
  };

  if (typeof motion.addEventListener === 'function') {
    motion.addEventListener('change', onMotionChange);
  } else if (typeof motion.addListener === 'function') {
    motion.addListener(onMotionChange);
  }
}

/**
 * Loads the visitor chat panel module (once). A missing module is not an
 * error: the CTA simply falls back to the launcher.
 *
 * @returns {Promise<object|null>}
 */
function loadChatModule() {
  if (!chatModulePromise) {
    chatModulePromise = import('./visitor-chat-panel.js?v=1').catch(() => null);
  }
  return chatModulePromise;
}

/**
 * Focuses the round launcher: the fallback when the panel cannot be opened.
 */
function focusLauncher() {
  const launcher = document.getElementById(LAUNCHER_ID);
  if (!launcher || typeof launcher.focus !== 'function') {
    return;
  }
  try {
    launcher.focus({ preventScroll: true });
  } catch (error) {
    launcher.focus();
  }
}

/**
 * Opens the visitor chat panel from a landing CTA.
 */
async function openAssistant() {
  const mod = await loadChatModule();
  let opened = false;

  if (mod && typeof mod.openVisitorChatPanel === 'function') {
    try {
      opened = mod.openVisitorChatPanel() === true;
    } catch (error) {
      opened = false;
    }
  }

  if (!opened) {
    focusLauncher();
  }
}

/**
 * Wires every [data-open-assistant] trigger (the hero CTA and any other one
 * added later).
 */
function initAssistantCtas() {
  document.addEventListener('click', (event) => {
    const target = event.target;
    if (!target || typeof target.closest !== 'function') {
      return;
    }
    const trigger = target.closest('[data-open-assistant]');
    if (!trigger) {
      return;
    }
    event.preventDefault();
    void openAssistant();
  });
}

function init() {
  initReveal();
  initAssistantCtas();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', init, { once: true });
} else {
  init();
}
