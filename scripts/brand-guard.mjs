#!/usr/bin/env node
// Fail if a retired brand name appears in source. Scans recursively from the
// repo root, skipping VCS, vendored/reference trees, and binary files.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

// Split so this file does not match itself.
const BRANDS = [['any', 'wear'].join(''), ['de', 'cart'].join('')];
const BRAND_RE = new RegExp(BRANDS.join('|'), 'i');

const SKIP_DIRS = new Set([
  '.git',
  '2.20_0',
  'security-audit',
  'node_modules',
  'dist',
  '__pycache__',
]);

const SKIP_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.wasm',
  '.task',
  '.zip',
  '.pyc',
]);

const matches = [];

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const abs = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(abs);
      continue;
    }
    if (!entry.isFile()) continue;
    if (SKIP_EXTS.has(extname(entry.name).toLowerCase())) continue;

    let text;
    try {
      text = readFileSync(abs, 'utf8');
    } catch {
      continue;
    }

    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (BRAND_RE.test(lines[i])) {
        matches.push(`${relative(root, abs)}:${i + 1}: ${lines[i].trim()}`);
      }
    }
  }
}

walk(root);

if (matches.length > 0) {
  console.error(`brand-guard: ${matches.length} retired brand reference(s)`);
  for (const line of matches) console.error(`  ${line}`);
  process.exit(1);
}

console.log('brand guard: clean');
