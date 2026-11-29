// Bootstraps the SHARED site knowledge used by the visitor chat.
//
// The API keeps ONE global RAG source with this site's own content, scoped to
// the heart (not to a visitor, not to a session): the first visitor who opens
// the chat asks the API to create it, and every later visitor reuses it. The
// server owns the decision, this module only triggers it and remembers when
// it last asked so a normal visit does not pay a network round trip.
//
// Contract of POST /rag/site-source/ensure:
//   { data: { status: 'created' | 'refreshed' | 'reused' | 'busy', ... } }
// 'busy' means another request is already preparing the source: it is not an
// error and the chat can continue with whatever the RAG already holds.

import { apiUrl } from './api-base.js';
import { resolveHeart } from './heart.js?v=1';

// Re-ask after this long. The API refreshes the shared source when its own
// TTL expires, so a returning visitor eventually triggers that check.
const RECHECK_MS = 6 * 60 * 60 * 1000;
const STORAGE_PREFIX = 'site_rag_checked_v1:';
// The crawl is bounded server-side; this cap only protects the UI.
const DEFAULT_TIMEOUT_MS = 75_000;

function lastCheckedAt(heart) {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + heart);
    const at = raw ? Number(raw) : 0;
    return Number.isFinite(at) ? at : 0;
  } catch (_) {
    return 0;
  }
}

function rememberCheck(heart) {
  try {
    window.localStorage.setItem(STORAGE_PREFIX + heart, String(Date.now()));
  } catch (_) {
    // Storage can be unavailable (private mode); the server stays authoritative.
  }
}

/**
 * Asks the API to make sure the shared site RAG exists (and is fresh).
 *
 * Never throws: the visitor chat must keep working when the site knowledge
 * cannot be prepared.
 *
 * @param {{ heart?: string, timeoutMs?: number, force?: boolean }} [options]
 * @returns {Promise<{ status: string, ok: boolean }>}
 */
export async function ensureSiteRag(options = {}) {
  const timeoutMs = Number.isFinite(options.timeoutMs) ? options.timeoutMs : DEFAULT_TIMEOUT_MS;
  const heart = options.heart || window.WALLET_HEART || (await resolveHeart());

  if (!heart) {
    return { status: 'skipped', ok: false };
  }

  if (options.force !== true && Date.now() - lastCheckedAt(heart) < RECHECK_MS) {
    return { status: 'skipped', ok: true };
  }

  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(apiUrl('/rag/site-source/ensure'), {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        'X-Heart-Id': heart,
      },
      body: JSON.stringify({ heart }),
      signal: controller.signal,
    });

    const payload = await response.json().catch(() => null);
    const data = payload && payload.data ? payload.data : {};
    const status = typeof data.status === 'string' ? data.status : (response.ok ? 'unknown' : 'error');

    // A busy server is another request already preparing the source: that
    // attempt is NOT remembered, so the next open asks again and the visitor
    // does not wait six hours for a source that may still be missing.
    if (response.ok && status !== 'busy') {
      rememberCheck(heart);
    }

    return { status, ok: response.ok };
  } catch (error) {
    return { status: error && error.name === 'AbortError' ? 'timeout' : 'error', ok: false };
  } finally {
    window.clearTimeout(timer);
  }
}
