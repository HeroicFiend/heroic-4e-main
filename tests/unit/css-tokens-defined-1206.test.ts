/**
 * 0.8.365: every CSS custom property the client reads with var(--x) is defined somewhere in the client (a "--x:"
 * declaration, or a '--x' key set on an inline style). 157 uses of 29 names that were never defined (--accent-primary,
 * --warning, --success, --bg-input, --border, --space-10 ...) drew their fallback colours, or nothing, instead of the
 * theme; they now read the theme's tokens.
 *
 * Run: node --import tsx --test tests/unit/css-tokens-defined-1206.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../packages/client/src');

// Set at run time by a library (reka-ui) or built in a template string (`var(--ability-${key})`).
const RUNTIME = new Set([
  '--reka-dropdown-menu-content-available-height',
  '--reka-dropdown-menu-content-transform-origin',
  '--ability-',
]);
// None left: VttPage.vue's one --accent-primary (listed here while another lane edited the page) reads --accent (lane F).
const KNOWN = new Set<string>([]);

function files(dir: string, out: string[] = []): string[] {
  for (const n of fs.readdirSync(dir)) {
    const p = path.join(dir, n);
    if (fs.statSync(p).isDirectory()) files(p, out);
    else if (/\.(vue|css|ts|js)$/.test(n)) out.push(p);
  }
  return out;
}

test('every var(--x) the client reads is defined in the client', () => {
  const all = files(ROOT);
  const defined = new Set<string>();
  const used: Array<[string, string]> = [];
  for (const f of all) {
    const s = fs.readFileSync(f, 'utf8');
    for (const m of s.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)) defined.add(m[1]);
    for (const m of s.matchAll(/['"`](--[a-zA-Z0-9_-]+)['"`]/g)) defined.add(m[1]);
    const rel = path.relative(ROOT, f).replace(/\\/g, '/');
    for (const m of s.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)/g)) used.push([rel, m[1]]);
  }
  const missing = used
    .filter(([rel, name]) => !defined.has(name) && !RUNTIME.has(name) && !KNOWN.has(`${rel}|${name}`))
    .map(([rel, name]) => `${rel}: ${name}`);
  assert.deepEqual(missing, []);
});
