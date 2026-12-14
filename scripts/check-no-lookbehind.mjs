#!/usr/bin/env node
/**
 * 0.8.351 (O-OPS-B, decision 18): fail when any built client chunk carries a regex lookbehind.
 *
 * Safari before 16.4 (iOS before 16.4) cannot PARSE a lookbehind group, so a chunk holding one fails to load and its
 * route renders blank there. The source rewrites them with packages/shared/src/rules/lookbehindFree.ts; this check runs
 * after `vite build` (verify-all's "client build" step, and deploy:hosting) so a new one cannot ship unnoticed.
 *
 *   node scripts/check-no-lookbehind.mjs                 # scans packages/client/dist/assets/*.js
 *   node scripts/check-no-lookbehind.mjs --dir <assets>  # another build's assets folder
 *
 * It looks for the raw characters "(?<=" and "(?<!" anywhere in a chunk (a regex literal or a string handed to
 * RegExp — both fail on those browsers, the second only when it runs). Exit 1 with the chunks and the text around each.
 * 0.8.353: it also scans packages/server/src and WARNS (exit code unchanged) on any lookbehind there.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = process.argv.indexOf('--dir');
const dir = at > 0 ? resolve(process.argv[at + 1]) : join(root, 'packages/client/dist/assets');

if (!existsSync(dir)) {
  console.error(`[no-lookbehind] no build at ${dir} — run the client build first`);
  process.exit(1);
}
const chunks = readdirSync(dir).filter(f => f.endsWith('.js'));
if (chunks.length === 0) {
  console.error(`[no-lookbehind] no .js chunks in ${dir}`);
  process.exit(1);
}

const NEEDLES = ['(?<=', '(?<!'];
const found = [];
for (const file of chunks) {
  const text = readFileSync(join(dir, file), 'utf8');
  for (const needle of NEEDLES) {
    for (let i = text.indexOf(needle); i >= 0; i = text.indexOf(needle, i + 1)) {
      found.push({ file, snippet: text.slice(Math.max(0, i - 40), i + 60).replace(/\s+/g, ' ') });
    }
  }
}

// 0.8.353 (O-OPS-C): the server source too, as a WARNING only. Node parses lookbehind fine and the server is never
// bundled for a browser, but server code gets copied into shared/client code, so keep it at zero and say so.
const serverDir = join(root, 'packages/server/src');
const serverFound = [];
const walkTs = (d) => {
  for (const ent of readdirSync(d, { withFileTypes: true })) {
    const p = join(d, ent.name);
    if (ent.isDirectory()) walkTs(p);
    else if (/\.(ts|mts|js|mjs)$/.test(ent.name)) {
      readFileSync(p, 'utf8').split('\n').forEach((line, i) => {
        if (NEEDLES.some(n => line.includes(n))) serverFound.push(`${p.slice(root.length + 1).replace(/\\/g, '/')}:${i + 1}: ${line.trim().slice(0, 100)}`);
      });
    }
  }
};
if (existsSync(serverDir)) walkTs(serverDir);
if (serverFound.length) {
  console.warn(`[no-lookbehind] WARN (not a failure): ${serverFound.length} lookbehind(s) in the server source — Node runs these, but keep them out of code that may move to shared/client:`);
  for (const l of serverFound.slice(0, 20)) console.warn(`  ${l}`);
} else {
  console.log('[no-lookbehind] server source: 0 lookbehinds');
}

const files = [...new Set(found.map(f => f.file))];
if (found.length) {
  console.error(`[no-lookbehind] FAIL: ${found.length} lookbehind(s) in ${files.length} of ${chunks.length} chunks — Safari 16.0–16.3 cannot parse these:`);
  for (const f of found.slice(0, 50)) console.error(`  ${f.file}: …${f.snippet}…`);
  if (found.length > 50) console.error(`  … and ${found.length - 50} more`);
  console.error('Rewrite them with packages/shared/src/rules/lookbehindFree.ts (guarded / splitAfter / LookbehindFree).');
  process.exit(1);
}
console.log(`[no-lookbehind] ok: 0 lookbehinds in ${chunks.length} chunks (${dir})`);
