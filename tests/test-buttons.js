'use strict';

// Verification for content/buttons.js — the qualification rules, host
// positioning and z-index math that decide where a Try-On button may appear.

const buttons = require('../content/buttons.js');

let passed = 0;
const failures = [];

function eq(label, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed += 1;
  else failures.push(`${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`);
}

const base = {
  pinned: false,
  visible: true,
  width: 600,
  height: 800,
  ratio: 0.75,
  innerWidth: 1440,
  navLike: false,
  asideLike: false,
  heroOfGroup: false,
  sameSizeCount: 1,
  totalImages: 6,
  medianRatio: 0.75,
};
const s = (over) => Object.assign({}, base, over);

// ── qualification ───────────────────────────────────────────────────────────
eq('normal product image qualifies', buttons.qualifies(s({})), true);
eq('already pinned is skipped', buttons.qualifies(s({ pinned: true })), false);
eq('invisible is skipped', buttons.qualifies(s({ visible: false })), false);
eq('119px is too small', buttons.qualifies(s({ width: 119, height: 800 })), false);
eq('120px is the threshold', buttons.qualifies(s({ width: 120, height: 120 })), true);
eq('near-full-width hero is skipped', buttons.qualifies(s({ width: 1300, innerWidth: 1440 })), false);
eq('85% of width still qualifies', buttons.qualifies(s({ width: 1200, innerWidth: 1440 })), true);
eq('nav/header/footer is skipped', buttons.qualifies(s({ navLike: true })), false);
eq('aside is skipped', buttons.qualifies(s({ asideLike: true })), false);
eq('aside hero is allowed', buttons.qualifies(s({ asideLike: true, heroOfGroup: true })), true);
// Repetition only rescues an image that already cleared the 120px gate: the
// size check runs first in the original and returns before the median rule.
eq('a repeated size (3x) always qualifies', buttons.qualifies(s({ width: 120, height: 600, sameSizeCount: 3 })), true);
eq('repetition cannot rescue an undersized image', buttons.qualifies(s({ width: 90, height: 600, sameSizeCount: 3 })), false);
eq('a repeated size bypasses nav too? no', buttons.qualifies(s({ navLike: true, sameSizeCount: 3 })), false);
eq('lone outlier ratio is skipped', buttons.qualifies(s({ ratio: 3.0, totalImages: 6, medianRatio: 0.75 })), false);
eq('tall but not an outlier qualifies', buttons.qualifies(s({ ratio: 1.2, totalImages: 6, medianRatio: 0.75 })), true);
eq('outlier rule needs >=4 images', buttons.qualifies(s({ ratio: 3.0, totalImages: 2, sameSizeCount: 1 })), true);

// ── media-only container ────────────────────────────────────────────────────
eq('img-only container', buttons.containerIsMediaOnly([{ tagName: 'IMG' }, { tagName: 'SOURCE' }]), true);
eq('container with text node wrapper fails', buttons.containerIsMediaOnly([{ tagName: 'IMG' }, { tagName: 'SPAN' }]), false);
eq('empty container fails', buttons.containerIsMediaOnly([]), false);
eq('existing button is tolerated', buttons.containerIsMediaOnly([
  { tagName: 'IMG' },
  { tagName: 'DIV', classList: { contains: (c) => c === 'vton-btn' } },
]), true);
eq('video and canvas count as media', buttons.containerIsMediaOnly([{ tagName: 'VIDEO' }, { tagName: 'CANVAS' }]), true);

// ── z-index ─────────────────────────────────────────────────────────────────
eq('no siblings → 1', buttons.zIndexFrom([], 'auto'), 1);
eq('max child + 1', buttons.zIndexFrom(['2', '7', 'auto'], 'auto'), 8);
eq('host z-index participates', buttons.zIndexFrom([], '10'), 11);
eq('auto and junk are ignored', buttons.zIndexFrom(['auto', '', null], 'auto'), 1);

// ── positioning ─────────────────────────────────────────────────────────────
const rect = { top: 100, left: 200 };
const hostRect = { top: 40, left: 50 };

const relative = buttons.positionFor(rect, hostRect, 'relative', 2, 4);
eq('relative host uses deltas + 8px inset', relative, { top: 66, left: 154, relativized: false });
eq('relative host is not relativized again', relative.relativized, false);

const staticPos = buttons.positionFor(rect, hostRect, 'static', 0, 0);
eq('static host is relativized', staticPos.relativized, true);
eq('static host keeps the 8px inset', [staticPos.top % 1, staticPos.left % 1], [0, 0]);

const noBorder = buttons.positionFor(rect, hostRect, 'relative', 0, 0);
eq('missing borders default cleanly', noBorder, { top: 68, left: 158, relativized: false });

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('buttons ✓');
