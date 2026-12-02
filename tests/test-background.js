'use strict';

// Verification for background.js — the dHash packing that dedupes garments.
// `chrome` is absent under Node, so the message listener stays unregistered and
// the module is safe to require.

const { packHash, isPublicHttpUrl } = require('../background.js');

let passed = 0;
const failures = [];

function eq(label, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed += 1;
  else failures.push(`${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`);
}

// 9x8 = 72 luma samples, exactly what the 9x8 thumbnail produces.
function luma(fn) {
  const out = [];
  for (let row = 0; row < 8; row += 1) {
    for (let col = 0; col < 9; col += 1) out.push(fn(row, col));
  }
  return out;
}

// ── known bit patterns ──────────────────────────────────────────────────────
eq('flat image hashes to zero', packHash(luma(() => 128)), '0000000000000000');

// Each row alternates 1,0,1,0… so every comparison is "left brighter" → 10101010
// per row, eight rows deep.
eq('alternating bright-first rows', packHash(luma((row, col) => (col % 2 === 0 ? 1 : 0))), 'aaaaaaaaaaaaaaaa');

// The inverse alternation flips every bit.
eq('alternating dark-first rows', packHash(luma((row, col) => (col % 2 === 0 ? 0 : 1))), '5555555555555555');

// A vertical gradient: each row strictly decreasing, so every comparison is true.
eq('strictly decreasing row', packHash(luma((row, col) => 200 - col)), 'ffffffffffffffff');

// ── shape guarantees ────────────────────────────────────────────────────────
const sample = packHash(luma((row, col) => (row * 9 + col) % 255));
eq('always 16 hex characters', sample.length, 16);
eq('lowercase hex only', /^[0-9a-f]{16}$/.test(sample), true);

// Independence from a single pixel: changing one sample must move the hash.
const base = luma(() => 100);
const tweaked = base.slice();
tweaked[0] = 200;
eq('a single bright pixel changes the hash', packHash(base) === packHash(tweaked), false);

// ── URL guard ───────────────────────────────────────────────────────────────
// Hash and garment fetches take URLs straight from page markup, so anything
// local or private must be refused before `fetch` runs.
for (const blocked of [
  'http://127.0.0.1:8765/x.png',
  'http://localhost/x.png',
  'http://LOCALHOST/x.png',
  'http://10.0.0.5/x.png',
  'http://172.20.0.1/x.png',
  'http://192.168.1.10/x.png',
  'http://169.254.169.254/latest/meta-data',
  'http://[::1]/x.png',
  'http://2130706433/x.png',
  'http://0x7f000001/x.png',
  'http://intranet/x.png',
  'http://printer.local/x.png',
  'http://user:pass@example.com/x.png',
  'file:///etc/passwd',
  'javascript:alert(1)',
  'data:image/png;base64,AAAA',
  'https://example.com:99999999/x.png',
  '',
  null,
]) {
  eq(`refuses ${JSON.stringify(blocked)}`, isPublicHttpUrl(blocked), false);
}

for (const allowed of [
  'https://cdn.shopify.com/s/files/dress.jpg',
  'http://example.com/img.png',
  'https://8.8.8.8/img.png',
]) {
  eq(`allows ${allowed}`, isPublicHttpUrl(allowed), true);
}

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('background ✓');
