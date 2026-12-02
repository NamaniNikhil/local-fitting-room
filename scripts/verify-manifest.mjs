#!/usr/bin/env node
// Validate manifest.json against the invariants this project depends on.
// No dependencies: plain Node, run from the repo root.

import { readFileSync, existsSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = join(root, 'manifest.json');
const errors = [];

function fail(message) {
  errors.push(message);
}

function isFile(relPath) {
  const abs = join(root, relPath);
  return existsSync(abs) && statSync(abs).isFile();
}

function expectPath(label, relPath) {
  if (typeof relPath !== 'string' || relPath.length === 0) {
    fail(`${label}: missing or not a string`);
    return;
  }
  if (!isFile(relPath)) fail(`${label}: ${relPath} does not exist on disk`);
}

let manifest;
try {
  manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
} catch (err) {
  console.error(`verify-manifest: cannot read manifest.json: ${err.message}`);
  process.exit(1);
}

// ── core fields ─────────────────────────────────────────────────────────────
if (manifest.manifest_version !== 3) {
  fail(`manifest_version must be 3 (got ${JSON.stringify(manifest.manifest_version)})`);
}

const semver = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
if (typeof manifest.version !== 'string' || !semver.test(manifest.version)) {
  fail(`version must be semver (got ${JSON.stringify(manifest.version)})`);
}

if (typeof manifest.name !== 'string' || manifest.name.length < 1 || manifest.name.length > 45) {
  fail(`name must be 1..45 characters (got ${JSON.stringify(manifest.name)})`);
}

if (
  typeof manifest.description !== 'string' ||
  manifest.description.length < 1 ||
  manifest.description.length > 132
) {
  fail(`description must be 1..132 characters (got length ${manifest.description?.length})`);
}

// ── permissions ─────────────────────────────────────────────────────────────
const permissions = Array.isArray(manifest.permissions) ? manifest.permissions : null;
if (!permissions) {
  fail('permissions must be an array');
} else {
  const sorted = [...permissions].sort();
  const expected = ['storage'];
  if (JSON.stringify(sorted) !== JSON.stringify(expected)) {
    fail(`permissions must be exactly ["storage"] (got ${JSON.stringify(permissions)})`);
  }
  if (permissions.includes('identity')) fail('permissions must not include "identity"');
  if (permissions.includes('declarativeNetRequest')) {
    fail('permissions must not include "declarativeNetRequest"');
  }
}

const raw = JSON.stringify(manifest);
if (raw.includes('update_url')) fail('manifest must not contain "update_url"');
if (raw.includes('declarativeNetRequest')) fail('manifest must not contain "declarativeNetRequest"');
if (Object.prototype.hasOwnProperty.call(manifest, 'key')) fail('manifest must not contain "key"');

// ── referenced files ────────────────────────────────────────────────────────
const background = manifest.background || {};
const action = manifest.action || {};
const optionsUi = manifest.options_ui || {};

expectPath('background.service_worker', background.service_worker);
expectPath('action.default_popup', action.default_popup);
expectPath('options_ui.page', optionsUi.page);

for (const [size, relPath] of Object.entries(manifest.icons || {})) {
  expectPath(`icons.${size}`, relPath);
}
for (const [size, relPath] of Object.entries(action.default_icon || {})) {
  expectPath(`action.default_icon.${size}`, relPath);
}

const contentScripts = Array.isArray(manifest.content_scripts) ? manifest.content_scripts : [];
if (contentScripts.length === 0) fail('content_scripts must contain at least one entry');

const jsOrder = [];
for (const [index, entry] of contentScripts.entries()) {
  const js = Array.isArray(entry.js) ? entry.js : [];
  for (const relPath of js) expectPath(`content_scripts[${index}].js`, relPath);
  jsOrder.push(...js);
}

// ── content-script load order ───────────────────────────────────────────────
const expectedOrder = [
  'content/gate.js',
  'content/scan.js',
  'content/buttons.js',
  'content/session.js',
  'content.js',
];
if (JSON.stringify(jsOrder) !== JSON.stringify(expectedOrder)) {
  fail(
    `content script order must be exactly [${expectedOrder.join(', ')}] ` +
      `(got [${jsOrder.join(', ')}])`,
  );
}

// ── result ──────────────────────────────────────────────────────────────────
if (errors.length > 0) {
  console.error(`verify-manifest: ${errors.length} problem(s)`);
  for (const err of errors) console.error(`  ✗ ${err}`);
  process.exit(1);
}

console.log(
  `verify-manifest: ok — MV${manifest.manifest_version}, ` +
    `${manifest.name} v${manifest.version}, ` +
    `${permissions.length} permission(s), ${jsOrder.length} content script(s)`,
);
