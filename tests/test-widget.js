'use strict';

// End-to-end verification of content.js. The real widget boots against a small
// fake DOM, so the assertions exercise the actual state machine: gating,
// auto-open, the countdown, the try-on budget, the error taxonomy and
// persistence — not a reimplementation of it.

const path = require('path');
const { makeWindow, makeDocument } = require('./fakedom.js');

const passed = [];
const failures = [];

function ok(label, condition, detail) {
  if (condition) passed.push(label);
  else failures.push(label + (detail ? `\n    ${detail}` : ''));
}

function eq(label, actual, expected) {
  ok(label, JSON.stringify(actual) === JSON.stringify(expected),
    `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// ── environment ─────────────────────────────────────────────────────────────

const PRODUCT_LD = '{"@type":"Product","offers":{"@type":"Offer"}}';

const win = makeWindow();
const doc = makeDocument({
  title: "Women's Silk Dress",
  ogImage: 'https://www.zara.com/img/dress.jpg',
  jsonLd: [PRODUCT_LD],
});

let now = 1_700_000_000_000;
Date.now = () => now;

const intervals = new Map();
let intervalId = 1;
global.setInterval = (fn) => {
  const id = intervalId++;
  intervals.set(id, fn);
  return id;
};
global.clearInterval = (id) => intervals.delete(id);
global.setTimeout = () => 0;
global.clearTimeout = () => {};
global.requestAnimationFrame = () => 0;

function tick() {
  for (const fn of Array.from(intervals.values())) fn();
}

const observerInstances = [];
global.MutationObserver = class {
  constructor(cb) {
    this.cb = cb;
    observerInstances.push(this);
  }
  observe() {}
  disconnect() {}
  fire() {
    this.cb([], this);
  }
};

const sent = [];
let tryOnReply = { ok: true, image: 'data:image/png;base64,ONE' };
let hashReply = { hash: 'aaaaaaaaaaaaaaaa' };

global.chrome = {
  runtime: {
    sendMessage: async (message) => {
      sent.push(message);
      if (message.type === 'TRYON') return tryOnReply;
      if (message.type === 'HASH_IMAGE') return hashReply;
      return {};
    },
  },
  storage: {
    local: {
      get: (_key, cb) => cb({}),
      set: () => {},
    },
    onChanged: { addListener: () => {} },
  },
};

global.window = win;
global.document = doc;
global.location = {
  protocol: 'https:',
  hostname: 'www.zara.com',
  href: 'https://www.zara.com/p/womens-silk-dress',
  pathname: '/p/womens-silk-dress',
  search: '',
  hash: '',
};

// The manifest loads these first; requiring them here mirrors that order.
require('../content/session.js');
require('../content/gate.js');
require('../content.js');

const shadow = doc.body.children[0].shadowRoot;
const $ = (id) => shadow.getElementById(id);
const flush = async (n) => {
  for (let i = 0; i < (n || 8); i += 1) await new Promise((r) => setImmediate(r));
};
const cardButtons = () => $('card-actions').children.map((b) => b.textContent);

(async () => {
  // ── public API + gating ───────────────────────────────────────────────────
  ok('widget API is exposed', Boolean(win.__ltryon.widget), 'window.__ltryon.widget missing');
  ok('launcher is rendered', Boolean($('launcher')));
  ok('auto-open happened on a product page', win.__ltryon.widget.isOpen());
  ok('detected garment became the preview', $('preview').hidden === false);
  ok('gate classified the page', $('tag').textContent.length > 0, `tag was "${$('tag').textContent}"`);

  // ── countdown ─────────────────────────────────────────────────────────────
  eq('clock is visible with a garment', $('clock').hidden, false);
  eq('clock starts at one minute', $('clock-time').textContent, '1:00');
  eq('counter starts at five', $('counter').textContent, '5 of 5 left');
  now += 30_000;
  tick();
  eq('clock counts down', $('clock-time').textContent, '0:30');
  eq('clock warns under ten seconds', (() => { now += 25_000; tick(); return $('clock').dataset.warn; })(), '1');

  // ── a try-on spends budget ────────────────────────────────────────────────
  $('primary').click();
  await flush();
  eq('one try-on recorded', $('counter').textContent, '4 of 5 left');
  ok('result image is shown', $('result').hidden === false);
  eq('result src is the reply', $('result').src, 'data:image/png;base64,ONE');

  const request = sent.find((m) => m.type === 'TRYON');
  eq('category travels with the request', request.category, 'dress');
  ok('garment ref travels with the request', typeof request.garmentRef === 'string' && request.garmentRef.length > 0);
  eq('activity restarted the clock', $('clock-time').textContent, '1:00');

  // ── budget exhaustion ─────────────────────────────────────────────────────
  for (let i = 0; i < 4; i += 1) {
    tryOnReply = { ok: true, image: `data:image/png;base64,N${i}` };
    $('primary').click();
    await flush();
  }
  eq('session ends after five', $('card').hidden, false);
  eq('limit copy names the cap', $('card-title').textContent, "You're out of try-ons.");
  eq('limit copy counts the used budget', $('card-sub').textContent,
    '5 of 5 try-ons used. Start a new session to keep going.');
  eq('clock is hidden when ended', $('clock').hidden, true);

  // ── restart ───────────────────────────────────────────────────────────────
  $('card-actions').children[0].click();
  await flush();
  eq('restart clears the card', $('card').hidden, true);
  eq('restart restores the budget', $('counter').textContent, '5 of 5 left');

  // ── error taxonomy: server up, no backend ─────────────────────────────────
  tryOnReply = { ok: false, code: 'NO_MODEL', error: 'no model loaded' };
  $('primary').click();
  await flush();
  eq('NO_MODEL is named precisely', $('card-title').textContent, 'Model not loaded');
  eq('NO_MODEL is retryable', cardButtons(), ['Retry', 'Close']);

  // ── error taxonomy: terminal ──────────────────────────────────────────────
  tryOnReply = { ok: false, code: 'UNSUPPORTED', error: 'not a garment' };
  $('card-actions').children[0].click();
  await flush();
  await flush();
  eq('UNSUPPORTED uses the shipped copy', $('card-title').textContent, 'This item is not supported');
  eq('UNSUPPORTED offers no retry', cardButtons(), ['Change image', 'Close']);

  // ── user intent: clearing the garment must survive page churn ─────────────
  $('card-actions').children[0].click();
  await flush();
  eq('change image clears the preview', $('preview').hidden, true);
  eq('change image resets the primary action', $('primary').textContent, 'Choose a garment');

  observerInstances.forEach((o) => o.fire());
  await flush();
  eq('a page mutation cannot re-detect a cleared garment', $('primary').textContent, 'Choose a garment');
  eq('the cleared pane stays empty', $('empty').hidden, false);

  // ── close persists ────────────────────────────────────────────────────────
  $('close').click();
  await flush();
  eq('close hides the panel', $('panel').hidden, true);
  eq('close is remembered for the tab', win.sessionStorage.getItem('_ltryon_open'), '0');

  // A navigation is a fresh page context, so it may open again.
  win.dispatch('popstate');
  await flush();
  eq('navigation re-opens the pane', win.__ltryon.widget.isOpen(), true);

  // ── reload restores the last garment ──────────────────────────────────────
  eq('open state is remembered', win.sessionStorage.getItem('_ltryon_open'), '1');

  // ── timeout ───────────────────────────────────────────────────────────────
  now += 61_000;
  tick();
  eq('an expired clock ends the session', $('card').hidden, false);
  eq('timeout is distinguished from the limit', $('card-title').textContent, 'Your session timed out.');
  ok('timeout copy names the window', /60s without activity/.test($('card-sub').textContent), $('card-sub').textContent);

  // ── report ────────────────────────────────────────────────────────────────
  console.log(`\n${passed.length} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log('  \u2717 ' + f);
    process.exit(1);
  }
  console.log('widget \u2713');
})().catch((err) => {
  console.error('widget harness crashed:', err);
  process.exit(1);
});
