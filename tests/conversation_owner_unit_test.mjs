#!/usr/bin/env node
// Deterministic unit tests for conversation ownership in sessionStorage.

import assert from 'node:assert/strict';
import {
  CONVERSATION_OWNER_STORAGE_KEY,
  CONVERSATION_STORAGE_KEY,
  clearConversationId,
  isConversationNotFoundError,
  readConversationId,
  writeConversationId,
} from '../js/conversation-session.js';

class MemoryStorage {
  constructor(entries = {}) {
    this.entries = new Map(Object.entries(entries));
  }

  getItem(key) {
    return this.entries.has(key) ? this.entries.get(key) : null;
  }

  setItem(key, value) {
    this.entries.set(key, String(value));
  }

  removeItem(key) {
    this.entries.delete(key);
  }
}

function assertConversationKeysCleared(storage) {
  assert.equal(storage.getItem(CONVERSATION_STORAGE_KEY), null);
  assert.equal(storage.getItem(CONVERSATION_OWNER_STORAGE_KEY), null);
}

// The same owner keeps the conversation across reloads.
{
  const storage = new MemoryStorage({
    [CONVERSATION_STORAGE_KEY]: 'conversation-1',
    [CONVERSATION_OWNER_STORAGE_KEY]: 'user-1',
  });

  assert.equal(readConversationId(storage, 'user-1'), 'conversation-1');
  assert.equal(storage.getItem(CONVERSATION_STORAGE_KEY), 'conversation-1');
  assert.equal(storage.getItem(CONVERSATION_OWNER_STORAGE_KEY), 'user-1');
}

// A different owner discards the inherited conversation and both keys.
{
  const storage = new MemoryStorage({
    [CONVERSATION_STORAGE_KEY]: 'conversation-1',
    [CONVERSATION_OWNER_STORAGE_KEY]: 'user-1',
  });

  assert.equal(readConversationId(storage, 'user-2'), null);
  assertConversationKeysCleared(storage);
}

// Legacy entries have no owner and remain usable as a recovery candidate.
{
  const storage = new MemoryStorage({
    [CONVERSATION_STORAGE_KEY]: 'conversation-legacy',
  });

  assert.equal(readConversationId(storage, 'user-1'), 'conversation-legacy');
  assert.equal(storage.getItem(CONVERSATION_STORAGE_KEY), 'conversation-legacy');
}

// A visitor cannot continue a conversation owned by an authenticated user.
{
  const storage = new MemoryStorage({
    [CONVERSATION_STORAGE_KEY]: 'conversation-1',
    [CONVERSATION_OWNER_STORAGE_KEY]: 'user-1',
  });

  assert.equal(readConversationId(storage, null), null);
  assertConversationKeysCleared(storage);
}

// Writing records both the conversation id and its current owner.
{
  const storage = new MemoryStorage();

  writeConversationId(storage, 'conversation-2', 'user-2');
  assert.equal(storage.getItem(CONVERSATION_STORAGE_KEY), 'conversation-2');
  assert.equal(storage.getItem(CONVERSATION_OWNER_STORAGE_KEY), 'user-2');

  clearConversationId(storage);
  assertConversationKeysCleared(storage);
}

// Only the documented API validation error triggers transparent recovery.
{
  const payload = {
    error: {
      code: 'VALIDATION_ERROR',
      message: 'No encontramos esa conversación. Revisa el identificador e inténtalo nuevamente.',
    },
  };

  assert.equal(isConversationNotFoundError(400, payload), true);
  assert.equal(isConversationNotFoundError(422, payload), false);
  assert.equal(isConversationNotFoundError(400, {
    error: { code: 'OTHER_CODE', message: payload.error.message },
  }), false);
  assert.equal(isConversationNotFoundError(400, {
    error: { code: 'VALIDATION_ERROR', message: 'Otro error de validación.' },
  }), false);
}

console.log('conversation owner unit tests: PASS');
