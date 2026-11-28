#!/usr/bin/env node
// End-to-end CDP check for conversation ownership across account changes.
//
// Scenarios:
//   A. A legacy conversation id without an owner is rejected by the API and
//      recovered transparently with a new conversation.
//   B. A conversation owned by another user is discarded before the request.
//   C. A real conversation with the correct owner survives a page reload and
//      continues the same API conversation.
//
// Exit code 0 means every scenario received a non-empty assistant answer and
// never displayed the conversation-not-found error.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

const argv = process.argv.slice(2);

function optionValue(name, fallback = '') {
  const inline = argv.find((value) => value.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);

  const index = argv.indexOf(`--${name}`);
  if (index === -1) return fallback;

  const value = argv[index + 1];
  if (value === undefined || value.startsWith('--')) return '';
  return value;
}

const URL_BASE = String(optionValue('url', 'https://asisjud.djlabs.cl')).replace(/\/+$/, '');
const CDP_PORT = Number(optionValue('cdp', '9333'));
const EMAIL_ARG = String(optionValue('email', process.env.CDP_QA_EMAIL || '')).trim();
const PASSWORD_ARG = String(optionValue('password', process.env.CDP_QA_PASSWORD || process.env.QA_PASSWORD || ''));
const QUESTION = String(
  optionValue(
    'question',
    'Responde en una sola frase breve: ¿qué es un contrato de arrendamiento en Chile?',
  ),
);
const SHOTS_DIR = String(optionValue('shots', '')).trim();
const CONVERSATION_ERROR = 'No encontramos esa conversación';

if (EMAIL_ARG && !PASSWORD_ARG) {
  console.error('--email requires --password or CDP_QA_PASSWORD/QA_PASSWORD.');
  process.exit(1);
}

const EMAIL = EMAIL_ARG || `qa.conversation.owner.${Date.now().toString(36)}@djlabs.cl`;
const PASSWORD = PASSWORD_ARG || `Qa-${randomUUID()}-Aa1!`;
const RUN_ID = Date.now().toString(36);

if (SHOTS_DIR) mkdirSync(SHOTS_DIR, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// ----- Minimal CDP client ----------------------------------------------------

class Cliente {
  constructor(socket) {
    this.socket = socket;
    this.id = 0;
    this.pending = new Map();
    this.requests = [];
    this.responses = [];
    this.consoleErrors = [];

    socket.addEventListener('message', (event) => {
      const message = JSON.parse(event.data);

      if (message.id && this.pending.has(message.id)) {
        const { resolve, reject } = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) {
          reject(new Error(`${message.error.message} ${JSON.stringify(message.error.data ?? {})}`));
        } else {
          resolve(message.result);
        }
        return;
      }

      if (!message.method) return;

      if (message.method === 'Network.requestWillBeSent') {
        const request = message.params.request;
        let body = null;
        try {
          body = JSON.parse(String(request.postData || '{}'));
        } catch (_) {
          body = null;
        }
        this.requests.push({
          id: message.params.requestId,
          method: request.method,
          url: request.url,
          body,
        });
      }

      if (message.method === 'Network.responseReceived') {
        const request = this.requests.find((item) => item.id === message.params.requestId);
        this.responses.push({
          requestId: message.params.requestId,
          method: request ? request.method : message.params.response.requestMethod,
          url: message.params.response.url,
          status: message.params.response.status,
        });
      }

      if (message.method === 'Runtime.exceptionThrown') {
        const details = message.params.exceptionDetails || {};
        this.consoleErrors.push(
          (details.exception && (details.exception.description || details.exception.value)) || details.text || 'Unknown exception',
        );
      }
    });
  }

  send(method, params = {}, { timeout = 30000 } = {}) {
    const id = ++this.id;
    const payload = { id, method, params };
    if (this.sessionId) payload.sessionId = this.sessionId;
    this.socket.send(JSON.stringify(payload));

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}`));
      }, timeout);

      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
    });
  }

  async evaluate(expression) {
    const result = await this.send('Runtime.evaluate', {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (result.exceptionDetails) {
      throw new Error(
        result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'Evaluation failed',
      );
    }
    return result.result?.value;
  }

  async waitFor(expression, { timeout = 30000, interval = 150, label = '' } = {}) {
    const deadline = Date.now() + timeout;
    let lastError = null;

    while (Date.now() < deadline) {
      try {
        const value = await this.evaluate(`return (${expression});`);
        if (value) return value;
      } catch (error) {
        lastError = error;
      }
      await sleep(interval);
    }

    throw new Error(`Timed out${label ? ` waiting for ${label}` : ''}${lastError ? `: ${lastError.message}` : ''}`);
  }
}

// ----- CDP connection --------------------------------------------------------

async function connect() {
  const base = `http://127.0.0.1:${CDP_PORT}`;
  let version;
  try {
    version = await (await fetch(`${base}/json/version`)).json();
  } catch (error) {
    throw new Error(`Chrome/CDP is not available at ${base}: ${error.message}`);
  }

  const socket = new WebSocket(version.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', () => reject(new Error(`Cannot connect to CDP at ${base}`)), { once: true });
  });

  const client = new Cliente(socket);
  const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true });
  client.sessionId = sessionId;

  await client.send('Page.enable');
  await client.send('Runtime.enable');
  await client.send('Network.enable');
  await client.send('DOM.enable');
  await client.send('Network.setCacheDisabled', { cacheDisabled: true }).catch(() => {});
  await client.send('Network.clearBrowserCache').catch(() => {});
  await client.send('Network.clearBrowserCookies').catch(() => {});

  return { client, targetId, socket };
}

async function navigate(client, url) {
  await client.send('Page.navigate', { url });
  await client.waitFor("document.readyState === 'complete'", { label: 'the page to load' });
}

async function reload(client) {
  await client.send('Page.reload', { ignoreCache: true });
  await sleep(500);
  await client.waitFor("document.readyState === 'complete'", { label: 'the page to reload' });
}

// ----- Assertions ------------------------------------------------------------

const summary = { passed: 0, failed: 0, failures: [] };

function check(condition, label, detail = '') {
  if (condition) {
    summary.passed += 1;
    console.log(`  PASS  ${label}${detail ? ` — ${detail}` : ''}`);
    return true;
  }

  summary.failed += 1;
  summary.failures.push({ label, detail });
  console.log(`  FAIL  ${label}${detail ? ` — ${detail}` : ''}`);
  return false;
}

function short(value, limit = 240) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > limit ? `${text.slice(0, limit)}…` : text;
}

// ----- Page helpers ----------------------------------------------------------

async function resolveApiBase(client) {
  return client.evaluate(`
    const module = await import('/js/api-base.js');
    return module.apiUrl('');
  `);
}

async function registerQaAccount(apiBase) {
  if (EMAIL_ARG) return true;

  try {
    const response = await fetch(`${apiBase}/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        name: 'QA Conversation Owner',
        email: EMAIL,
        password: PASSWORD,
        terms_accepted: true,
      }),
    });
    const payload = await response.json().catch(() => null);
    const registered = response.ok && payload && payload.success === true;
    check(
      registered,
      'QA account is registered',
      registered ? EMAIL : `HTTP ${response.status}: ${short(payload && payload.error && payload.error.message)}`,
    );
    return registered;
  } catch (error) {
    check(false, 'QA account is registered', error.message);
    return false;
  }
}

async function login(client) {
  const formReady = await client.evaluate(`
    return !!document.querySelector('#login-form')
      && !!document.querySelector('#login-email')
      && !!document.querySelector('#login-password');
  `);
  if (!check(formReady, 'login form is available')) return false;

  const submitted = await client.evaluate(`
    const email = document.querySelector('#login-email');
    const password = document.querySelector('#login-password');
    const submit = document.querySelector('#login-form button[type="submit"]');
    if (!email || !password || !submit) return false;
    email.value = ${JSON.stringify(EMAIL)};
    email.dispatchEvent(new Event('input', { bubbles: true }));
    password.value = ${JSON.stringify(PASSWORD)};
    password.dispatchEvent(new Event('input', { bubbles: true }));
    submit.click();
    return true;
  `);
  if (!check(submitted, 'login form is submitted', EMAIL)) return false;

  try {
    await client.waitFor(
      `(() => {
        const dashboard = document.querySelector('#view-dashboard');
        return dashboard && !dashboard.classList.contains('hidden') ? true : null;
      })()`,
      { timeout: 30000, label: 'the authenticated dashboard' },
    );
  } catch (error) {
    const loginError = await client.evaluate(`
      const element = document.querySelector('#login-error');
      return element ? (element.textContent || '').trim() : '';
    `);
    check(false, 'authenticated dashboard appears', loginError || error.message);
    return false;
  }

  check(true, 'authenticated dashboard appears', EMAIL);
  return true;
}

async function currentUserId(client) {
  return client.evaluate(`
    const { apiUrl } = await import('/js/api-base.js');
    const response = await fetch(apiUrl('/auth/me'), {
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    const payload = await response.json();
    const id = payload && payload.data && payload.data.user && payload.data.user.id;
    return id === null || id === undefined ? '' : String(id);
  `);
}

async function waitForChatWidget(client) {
  try {
    await client.waitFor(
      `(() => {
        const dashboard = document.querySelector('#view-dashboard');
        const input = document.querySelector('.chat-widget textarea');
        return dashboard && !dashboard.classList.contains('hidden') && input ? true : null;
      })()`,
      { timeout: 30000, label: 'the chat widget' },
    );
    return true;
  } catch (error) {
    await client.evaluate(`
      const buttons = [...document.querySelectorAll('[data-panel="chat"]')];
      const visible = (element) => !!(element && element.getClientRects().length && !element.classList.contains('hidden'));
      const button = buttons.find(visible);
      if (button) button.click();
      return !!button;
    `).catch(() => {});
    try {
      await client.waitFor(
        `(() => document.querySelector('.chat-widget textarea') ? true : null)()`,
        { timeout: 30000, label: 'the chat widget after navigation' },
      );
      return true;
    } catch (_) {
      check(false, 'chat widget mounts', error.message);
      return false;
    }
  }
}

async function seedConversation(client, id, owner) {
  return client.evaluate(`
    sessionStorage.setItem('chat_conversation_id', ${JSON.stringify(id)});
    ${owner === null
      ? "sessionStorage.removeItem('chat_conversation_user');"
      : `sessionStorage.setItem('chat_conversation_user', ${JSON.stringify(owner)});`}
    return {
      id: sessionStorage.getItem('chat_conversation_id'),
      owner: sessionStorage.getItem('chat_conversation_user'),
    };
  `);
}

async function readStoredConversation(client) {
  return client.evaluate(`
    return {
      id: sessionStorage.getItem('chat_conversation_id'),
      owner: sessionStorage.getItem('chat_conversation_user'),
    };
  `);
}

async function askQuestion(client, question, label) {
  const requestBaseline = client.requests.length;
  const responseBaseline = client.responses.length;

  const submitted = await client.evaluate(`
    const widget = document.querySelector('.chat-widget');
    const input = widget && widget.querySelector('textarea');
    const submit = widget && widget.querySelector('button[type="submit"]');
    if (!input || !submit || submit.disabled) return null;
    const rows = [...document.querySelectorAll('.chat-messages > div')];
    const assistantBefore = rows.filter((row) => row.querySelector('.bubble-assistant')).length;
    const userBefore = rows.filter((row) => row.querySelector('.bubble-user')).length;
    input.value = ${JSON.stringify(question)};
    input.dispatchEvent(new Event('input', { bubbles: true }));
    submit.click();
    return { assistantBefore, userBefore };
  `);
  if (!check(Boolean(submitted), `${label}: question is submitted`)) return null;

  try {
    await client.waitFor(
      `(() => {
        const rows = [...document.querySelectorAll('.chat-messages > div')];
        const assistantCount = rows.filter((row) => row.querySelector('.bubble-assistant')).length;
        const submit = document.querySelector('.chat-widget button[type="submit"]');
        return assistantCount > ${submitted.assistantBefore} && submit && !submit.disabled ? true : null;
      })()`,
      { timeout: 90000, label: `${label} assistant response` },
    );
  } catch (error) {
    check(false, `${label}: assistant response arrives`, error.message);
    return null;
  }

  const bubbles = await client.evaluate(`
    const rows = [...document.querySelectorAll('.chat-messages > div')];
    const assistantRows = rows.filter((row) => row.querySelector('.bubble-assistant'));
    const userRows = rows.filter((row) => row.querySelector('.bubble-user'));
    const list = document.querySelector('.chat-messages');
    return {
      assistantBefore: ${submitted.assistantBefore},
      userBefore: ${submitted.userBefore},
      assistantCount: assistantRows.length,
      userCount: userRows.length,
      assistantTexts: assistantRows.map((row) => (row.dataset.messageText || '').trim()),
      userTexts: userRows.map((row) => (row.dataset.messageText || '').trim()),
      transcript: list ? (list.textContent || '') : '',
    };
  `);

  const requests = client.requests.slice(requestBaseline).filter(
    (request) => request.method === 'POST' && request.url.includes('/chat/completions'),
  );
  const responses = client.responses.slice(responseBaseline).filter(
    (response) => response.method === 'POST' && response.url.includes('/chat/completions'),
  );

  let responsePayload = null;
  const successfulResponse = [...responses].reverse().find((response) => response.status >= 200 && response.status < 300);
  if (successfulResponse) {
    try {
      const body = await client.send('Network.getResponseBody', { requestId: successfulResponse.requestId });
      responsePayload = JSON.parse(body.body);
    } catch (_) {
      responsePayload = null;
    }
  }

  return { bubbles, requests, responses, responsePayload };
}

async function capture(client, name) {
  if (!SHOTS_DIR) return;
  const { data } = await client.send('Page.captureScreenshot', { format: 'png' });
  writeFileSync(join(SHOTS_DIR, `${name}.png`), Buffer.from(data, 'base64'));
}

function printScenarioEvidence(label, seeded, mounted, stored, result, userId) {
  console.log(`\n  ${label} evidence:`);
  console.log(`    seeded conversation id: ${seeded.id || '<none>'}`);
  console.log(`    seeded owner: ${seeded.owner || '<absent>'}`);
  console.log(`    owner after mount: ${mounted.owner || '<absent>'}`);
  console.log(`    owner after request: ${stored.owner || '<absent>'}`);
  console.log(`    current user id: ${userId}`);
  console.log(`    conversation id after request: ${stored.id || '<none>'}`);

  if (result) {
    result.requests.forEach((request, index) => {
      const conversationId = request.body && request.body.conversation_id;
      console.log(
        `    request ${index + 1} conversation_id: ${conversationId || '<none>'}`,
      );
    });
    result.responses.forEach((response, index) => {
      console.log(`    response ${index + 1}: HTTP ${response.status}`);
    });
    const answer = result.bubbles.assistantTexts[result.bubbles.assistantTexts.length - 1] || '';
    console.log(`    IA: ${short(answer)}`);
  }
}

function validateScenario(label, result, options) {
  if (!result) return null;

  const answer = result.bubbles.assistantTexts[result.bubbles.assistantTexts.length - 1] || '';
  const transcript = result.bubbles.transcript || '';

  const userDelta = result.bubbles.userCount - result.bubbles.userBefore;
  const assistantDelta = result.bubbles.assistantCount - result.bubbles.assistantBefore;

  check(answer.length > 0, `${label}: assistant answer is not empty`, short(answer));
  check(!transcript.includes(CONVERSATION_ERROR), `${label}: conversation-not-found error is never displayed`);
  check(userDelta === 1, `${label}: question bubble is not duplicated`, `new bubbles=${userDelta}`);
  check(
    assistantDelta === 1,
    `${label}: assistant bubble is not duplicated`,
    `new bubbles=${assistantDelta}`,
  );

  if (options.expectedRequestCount !== undefined) {
    check(
      result.requests.length === options.expectedRequestCount,
      `${label}: expected ${options.expectedRequestCount} chat request(s)`,
      `count=${result.requests.length}`,
    );
  }

  if (options.firstRequestHasConversationId !== undefined) {
    const firstId = result.requests[0] && result.requests[0].body && result.requests[0].body.conversation_id;
    check(
      Boolean(firstId) === options.firstRequestHasConversationId,
      `${label}: first request conversation id state`,
      `conversation_id=${firstId || '<none>'}`,
    );
  }

  if (options.lastRequestHasConversationId !== undefined) {
    const last = result.requests[result.requests.length - 1];
    const lastId = last && last.body && last.body.conversation_id;
    check(
      Boolean(lastId) === options.lastRequestHasConversationId,
      `${label}: final request conversation id state`,
      `conversation_id=${lastId || '<none>'}`,
    );
  }

  return answer;
}

// ----- Main scenario ---------------------------------------------------------

console.log(`\ncdp_conversation_owner_test — front: ${URL_BASE} — CDP: ${CDP_PORT} — account: ${EMAIL}`);

let client = null;
let targetId = null;
let socket = null;

try {
  ({ client, targetId, socket } = await connect());
  await navigate(client, `${URL_BASE}/`);

  const apiBase = await resolveApiBase(client);
  if (!(await registerQaAccount(apiBase))) throw new Error('QA account registration failed');
  if (!(await login(client))) throw new Error('Authentication failed');

  const userId = await currentUserId(client);
  if (!check(Boolean(userId), 'current user id is available')) throw new Error('Current user id is unavailable');

  // Scenario A: legacy id without an owner.
  console.log('\nScenario A — legacy id without owner');
  const staleA = randomUUID();
  const seededA = await seedConversation(client, staleA, null);
  console.log(`  seeded: id=${seededA.id}, owner=<absent>`);
  await reload(client);
  if (!(await waitForChatWidget(client))) throw new Error('Chat widget did not mount for scenario A');
  const mountedA = await readStoredConversation(client);
  const resultA = await askQuestion(client, `${QUESTION} [A ${RUN_ID}]`, 'Scenario A');
  const storedA = await readStoredConversation(client);
  const answerA = validateScenario('Scenario A', resultA, {
    expectedRequestCount: 2,
    firstRequestHasConversationId: true,
    lastRequestHasConversationId: false,
  });
  if (answerA !== null) {
    const apiIdA = resultA.responsePayload && resultA.responsePayload.data
      ? resultA.responsePayload.data.conversation_id
      : '';
    check(Boolean(storedA.id), 'Scenario A: a new conversation id is stored');
    check(storedA.id !== staleA, 'Scenario A: the stale conversation id is replaced');
    check(storedA.owner === userId, 'Scenario A: the new conversation is owned by the current user');
    check(Boolean(apiIdA) && apiIdA === storedA.id, 'Scenario A: the API and browser store the same new id');
  }
  printScenarioEvidence('Scenario A', seededA, mountedA, storedA, resultA, userId);
  await capture(client, 'conversation-owner-a');

  // Scenario B: an id owned by another user is discarded before sending.
  console.log('\nScenario B — conversation owned by another user');
  const staleB = randomUUID();
  const foreignOwnerB = randomUUID();
  const seededB = await seedConversation(client, staleB, foreignOwnerB);
  console.log(`  seeded: id=${seededB.id}, owner=${seededB.owner}`);
  await reload(client);
  if (!(await waitForChatWidget(client))) throw new Error('Chat widget did not mount for scenario B');
  const mountedB = await readStoredConversation(client);
  check(mountedB.id === null, 'Scenario B: the foreign conversation id is discarded at mount', `id=${mountedB.id || '<none>'}`);
  check(mountedB.owner === null, 'Scenario B: the foreign owner is discarded at mount', `owner=${mountedB.owner || '<absent>'}`);
  const resultB = await askQuestion(client, `${QUESTION} [B ${RUN_ID}]`, 'Scenario B');
  const storedB = await readStoredConversation(client);
  const answerB = validateScenario('Scenario B', resultB, {
    expectedRequestCount: 1,
    lastRequestHasConversationId: false,
  });
  if (answerB !== null) {
    const apiIdB = resultB.responsePayload && resultB.responsePayload.data
      ? resultB.responsePayload.data.conversation_id
      : '';
    check(Boolean(storedB.id), 'Scenario B: a new conversation id is stored');
    check(storedB.id !== staleB, 'Scenario B: the foreign conversation id is not reused');
    check(storedB.owner === userId, 'Scenario B: the new conversation is owned by the current user');
    check(Boolean(apiIdB) && apiIdB === storedB.id, 'Scenario B: the API and browser store the same new id');
  }
  printScenarioEvidence('Scenario B', seededB, mountedB, storedB, resultB, userId);
  await capture(client, 'conversation-owner-b');

  // Scenario C: the real id and correct owner survive a reload.
  console.log('\nScenario C — continuity with the correct owner');
  const realId = storedB.id;
  const realOwner = storedB.owner;
  if (!check(Boolean(realId) && realOwner === userId, 'Scenario C: a real owned conversation is available')) {
    throw new Error('Scenario C cannot start without a real owned conversation');
  }
  await reload(client);
  if (!(await waitForChatWidget(client))) throw new Error('Chat widget did not mount for scenario C');
  const mountedC = await readStoredConversation(client);
  check(mountedC.id === realId, 'Scenario C: the real conversation id survives the reload', `id=${mountedC.id || '<none>'}`);
  check(mountedC.owner === userId, 'Scenario C: the correct owner survives the reload', `owner=${mountedC.owner || '<absent>'}`);
  const resultC = await askQuestion(client, `${QUESTION} [C ${RUN_ID}]`, 'Scenario C');
  const storedC = await readStoredConversation(client);
  const answerC = validateScenario('Scenario C', resultC, {
    expectedRequestCount: 1,
    firstRequestHasConversationId: true,
    lastRequestHasConversationId: true,
  });
  if (answerC !== null) {
    const requestIdC = resultC.requests[0] && resultC.requests[0].body && resultC.requests[0].body.conversation_id;
    const apiIdC = resultC.responsePayload && resultC.responsePayload.data
      ? resultC.responsePayload.data.conversation_id
      : '';
    check(requestIdC === realId, 'Scenario C: the request continues the real conversation id');
    check(apiIdC === realId, 'Scenario C: the API continues the same conversation id', `api id=${apiIdC || '<none>'}`);
    check(storedC.id === realId, 'Scenario C: the browser keeps the same conversation id');
    check(storedC.owner === userId, 'Scenario C: the browser keeps the correct owner');
  }
  printScenarioEvidence('Scenario C', { id: realId, owner: realOwner }, mountedC, storedC, resultC, userId);
  await capture(client, 'conversation-owner-c');
} catch (error) {
  summary.failed += 1;
  summary.failures.push({ label: 'fatal error', detail: error.message });
  console.error(`\nFATAL: ${error.message}`);
} finally {
  if (client && targetId) {
    await client.send('Target.closeTarget', { targetId }).catch(() => {});
  }
  if (socket) socket.close();
}

console.log(`\nSummary: ${summary.passed} passed, ${summary.failed} failed`);
for (const failure of summary.failures) {
  console.error(`  FAIL  ${failure.label}${failure.detail ? ` — ${failure.detail}` : ''}`);
}

process.exit(summary.failed === 0 ? 0 : 1);
