'use strict';

// Verification for content/scan.js — shadow-root enumeration, URL resolution,
// two-up grouping and the composite fallback. Uses plain object stubs: the
// module only ever calls querySelectorAll / getAttribute / offsetWidth.

const scan = require('../content/scan.js');

let passed = 0;
const failures = [];

function ok(label, condition, detail) {
  if (condition) passed += 1;
  else failures.push(label + (detail ? `\n    ${detail}` : ''));
}

function eq(label, actual, expected) {
  ok(label, JSON.stringify(actual) === JSON.stringify(expected), `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

// ── element stubs ───────────────────────────────────────────────────────────
function makeImg(src, opts) {
  const o = opts || {};
  return {
    tagName: 'IMG',
    src,
    currentSrc: o.currentSrc || '',
    srcset: o.srcset || '',
    offsetWidth: o.width === undefined ? 300 : o.width,
    offsetHeight: o.height === undefined ? 400 : o.height,
    parentElement: null,
    _attrs: o.attrs || {},
    getAttribute(name) {
      return this._attrs[name] || null;
    },
  };
}

function makeRoot(nodes) {
  const all = nodes || [];
  return {
    _nodes: all,
    querySelectorAll(sel) {
      if (sel === '*') return all;
      if (sel === 'img') return all.filter((n) => n.tagName === 'IMG');
      return [];
    },
  };
}

function host(shadow) {
  return { tagName: 'DIV', shadowRoot: shadow };
}

// ── shadow-root enumeration ─────────────────────────────────────────────────
const chain = [];
let current = makeRoot([]);
for (let i = 0; i < 8; i += 1) {
  const next = makeRoot([host(makeRoot([host(makeRoot([]))]))]);
  chain.push(next);
}

// A deliberately deep chain: each root exposes one more shadow host.
function buildChain(depth) {
  const roots = [];
  let deepest = makeRoot([]);
  roots.push(deepest);
  for (let i = 0; i < depth; i += 1) {
    deepest = makeRoot([host(deepest)]);
    roots.push(deepest);
  }
  return roots[roots.length - 1];
}

const deep = buildChain(9);
const found = scan.collectRoots(deep, 0, []);
eq('depth cap 6 collects 7 roots', found.length, 7);
ok('every collected entry is a root', found.every((r) => typeof r.querySelectorAll === 'function'));

// A chain of 3 nested roots exposes 2 shadow roots below the returned root.
const shallow = buildChain(2);
eq('shallow chain collects every shadow root', scan.collectRoots(shallow, 0, []).length, 2);

// ── allImages union ─────────────────────────────────────────────────────────
const docImg = makeImg('https://shop.test/a.jpg');
const shadowImg = makeImg('https://shop.test/b.jpg');
const innerShadow = makeRoot([shadowImg]);
const shadowHost = makeRoot([docImg, host(innerShadow)]);
const union = scan.allImages(shadowHost);
eq('union count', union.length, 2);
ok('union includes document image', union.includes(docImg));
ok('union includes shadow image', union.includes(shadowImg));

// ── bestSrc preference ──────────────────────────────────────────────────────
eq('srcset widest wins', scan.bestSrc(makeImg('small.jpg', {
  srcset: 'small.jpg 400w, big.jpg 1200w, mid.jpg 800w',
})), 'big.jpg');
eq('hi-res attribute beats srcset', scan.bestSrc(makeImg('small.jpg', {
  srcset: 'big.jpg 1200w',
  attrs: { 'data-zoom-image': 'zoom.jpg' },
})), 'zoom.jpg');
eq('falls back to currentSrc', scan.bestSrc(makeImg('', { currentSrc: 'cur.jpg' })), 'cur.jpg');
eq('falls back to src', scan.bestSrc(makeImg('plain.jpg')), 'plain.jpg');
eq('missing image → null', scan.bestSrc(null), null);

// ── garment URL resolution (Qe) ─────────────────────────────────────────────
const thumb = makeImg('https://shop.test/thumb.jpg', { width: 60, height: 80 });
const main = makeImg('https://shop.test/main.jpg', { width: 900, height: 1200 });
const pairParent = makeRoot([thumb, main]);
thumb.parentElement = pairParent;
main.parentElement = pairParent;

eq('prefers the >=80px sibling', scan.garmentUrlFor(thumb, null), 'https://shop.test/main.jpg');
eq('clicked image used when no sibling qualifies',
  scan.garmentUrlFor(makeImg('https://shop.test/solo.jpg', { width: 500, height: 600 }), null),
  'https://shop.test/solo.jpg');
eq('fallback used when node has no source', scan.garmentUrlFor(null, 'https://shop.test/fb.jpg'), 'https://shop.test/fb.jpg');
eq('data URL is passed through untouched',
  scan.bestSrc(makeImg('data:image/png;base64,AAA')),
  'data:image/png;base64,AAA');

// ── two-up grouping (Je) ────────────────────────────────────────────────────
const front = makeImg('https://shop.test/front.jpg', { width: 600, height: 800 });
const back = makeImg('https://shop.test/back.jpg', { width: 600, height: 800 });
const gallery = makeRoot([front, back]);
front.parentElement = gallery;
back.parentElement = gallery;

const group = scan.groupFor(front);
ok('same-size pair groups', Array.isArray(group) && group.length === 2);
eq('group contains both views', group.map((g) => g.src), [
  'https://shop.test/front.jpg',
  'https://shop.test/back.jpg',
]);

const odd = makeImg('https://shop.test/odd.jpg', { width: 300, height: 800 });
const mixed = makeRoot([front, odd]);
front.parentElement = mixed;
odd.parentElement = mixed;
eq('mismatched sizes do not group', scan.groupFor(front), null);

const trio = makeRoot([
  makeImg('a.jpg', { width: 600, height: 800 }),
  makeImg('b.jpg', { width: 600, height: 800 }),
  makeImg('c.jpg', { width: 600, height: 800 }),
]);
for (const node of trio.querySelectorAll('img')) node.parentElement = trio;
eq('three-up does not group', scan.groupFor(trio.querySelectorAll('img')[0]), null);

// ── composite degrades safely ───────────────────────────────────────────────
(async () => {
  const noCanvas = await scan.composite('https://shop.test/a.jpg', 'https://shop.test/b.jpg');
  eq('composite returns null without Image support', noCanvas, null);

  const single = await scan.garmentImageFor(front, null);
  eq('garmentImageFor falls back to the single view', single, 'https://shop.test/front.jpg');

  console.log(`\n${passed} passed, ${failures.length} failed`);
  if (failures.length) {
    for (const f of failures) console.log('  ✗ ' + f);
    process.exit(1);
  }
  console.log('scan ✓');
})();
