'use strict';

// Verification for content/session.js — countdown formatting, deadline
// arithmetic and the error/session-end copy that drives which card appears.

const session = require('../content/session.js');

let passed = 0;
const failures = [];

function eq(label, actual, expected) {
  if (JSON.stringify(actual) === JSON.stringify(expected)) passed += 1;
  else failures.push(`${label}\n    expected ${JSON.stringify(expected)}\n    actual   ${JSON.stringify(actual)}`);
}

// ── clock formatting ────────────────────────────────────────────────────────
eq('one minute', session.formatClock(60000), '1:00');
eq('rounds up a partial second', session.formatClock(59400), '1:00');
eq('five seconds left', session.formatClock(4500), '0:05');
eq('zero', session.formatClock(0), '0:00');
eq('negative clamps', session.formatClock(-500), '0:00');
eq('over a minute', session.formatClock(95000), '1:35');

// ── deadline arithmetic ─────────────────────────────────────────────────────
eq('unarmed clock', session.clockState(0, 1000), { armed: false, expired: false, remainingMs: 0 });
eq('running clock', session.clockState(61000, 1000), { armed: true, expired: false, remainingMs: 60000 });
eq('exactly at the deadline', session.clockState(1000, 1000).expired, true);
eq('past the deadline clamps to zero', session.clockState(1000, 9000), { armed: true, expired: true, remainingMs: 0 });

// ── error taxonomy ──────────────────────────────────────────────────────────
eq('no photo points at setup', session.errorSpec('NO_PERSON').action, 'Open setup');
eq('no photo is retryable', session.errorSpec('NO_PERSON').terminal, false);
eq('no server is retryable', session.errorSpec('NO_SERVER').terminal, false);
eq('no model names the backend', session.errorSpec('NO_MODEL').title, 'Model not loaded');
eq('timeout names the cause', session.errorSpec('TIMEOUT').title, 'Took too long');
eq('unsupported uses the shipped copy', session.errorSpec('UNSUPPORTED').title, 'This item is not supported');
eq('unsupported is terminal', session.errorSpec('UNSUPPORTED').terminal, true);
eq('unsupported restarts', session.errorSpec('UNSUPPORTED').action, 'Restart');
eq('unknown code falls back', session.errorSpec('WHATEVER').title, "We couldn't process that");
eq('null code falls back', session.errorSpec(null).title, "We couldn't process that");

// detail replaces the generic copy only when it is a real string
eq('detail overrides generic sub', session.errorSpec('SERVER', 'CUDA out of memory').sub, 'CUDA out of memory');
eq('blank detail keeps generic sub', session.errorSpec('SERVER', '   ').sub, 'Something went wrong.');
eq('missing detail keeps generic sub', session.errorSpec('SERVER').sub, 'Something went wrong.');
eq('terminal card ignores detail', session.errorSpec('UNSUPPORTED', 'nope').sub,
  'That image is not a garment this build can render. Try a product photo of clothing.');

// ── session-end copy ────────────────────────────────────────────────────────
eq('limit ending', session.sessionEndedSpec({ reason: 'limit', used: 5, max: 5 }),
  { title: "You're out of try-ons.", sub: '5 of 5 try-ons used. Start a new session to keep going.' });
eq('timeout ending', session.sessionEndedSpec({ reason: 'timeout', seconds: 60 }),
  { title: 'Your session timed out.', sub: '60s without activity on this garment. Start a new session to keep going.' });
eq('manual ending', session.sessionEndedSpec({ reason: 'manual', seconds: 60 }).title, 'Your session is up.');

console.log(`\n${passed} passed, ${failures.length} failed`);
if (failures.length) {
  for (const f of failures) console.log('  ✗ ' + f);
  process.exit(1);
}
console.log('session ✓');
