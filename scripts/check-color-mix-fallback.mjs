#!/usr/bin/env node
/**
 * 0.8.353 (O-OPS-C): read a built client's CSS and count how many color-mix() declarations over CSS variables carry the
 * Safari 16.0–16.1 fallback (packages/client/scripts/postcss-color-mix-fallback.mjs): the rule must be followed by the
 * `@supports not (color: color-mix(in srgb, currentColor, transparent))` copy with the same selector and property.
 * Literal mixes (no var()/currentColor) are counted apart: the minifier lowers those to plain colours, so any left in
 * the output is a browser-support gap too. Also counts color-mix() inside the JS chunks (inline styles: no fallback).
 *
 *   node scripts/check-color-mix-fallback.mjs                 # packages/client/dist/assets
 *   node scripts/check-color-mix-fallback.mjs --dir <assets>
 * Exit 1 when a var()-mix lacks its fallback.
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const at = process.argv.indexOf('--dir');
const dir = at > 0 ? resolve(process.argv[at + 1]) : join(root, 'packages/client/dist/assets');
if (!existsSync(dir)) { console.error(`[color-mix] no build at ${dir}`); process.exit(1); }

const condition = (params) => params.replace(/\s+/g, '').toLowerCase() === 'not(color:color-mix(insrgb,currentcolor,transparent))';
const isOurs = (n) => n?.type === 'atrule' && n.name === 'supports' && condition(n.params);
// the minifier adds -webkit- copies after the plugin ran; the unprefixed fallback covers them (same property in Safari)
const bare = (prop) => prop.replace(/^-(webkit|moz|ms)-/, '');
const dynamic = (v) => /color-mix\(/i.test(v) && /var\(|currentcolor/i.test(v);

let dyn = 0, covered = 0, literal = 0, blocks = 0;
const missing = [];
for (const f of readdirSync(dir).filter(x => x.endsWith('.css'))) {
  const ast = postcss.parse(readFileSync(join(dir, f), 'utf8'));
  ast.walkAtRules('supports', (a) => { if (isOurs(a)) blocks++; });
  ast.walkRules((rule) => {
    if (isOurs(rule.parent)) return;
    for (let p = rule.parent; p; p = p.parent) if (p.type === 'atrule' && /keyframes$/i.test(p.name)) return;
    rule.each((d) => {
      if (d.type !== 'decl' || !/color-mix\(/i.test(d.value)) return;
      if (!dynamic(d.value)) { literal++; return; }
      dyn++;
      const next = rule.next();
      const ok = isOurs(next) && next.nodes?.some(r => r.type === 'rule' && r.selector === rule.selector
        && r.nodes?.some(x => x.type === 'decl' && bare(x.prop) === bare(d.prop) && !/color-mix\(\s*in srgb,\s*[^)]*var\(/i.test(x.value)));
      if (ok) covered++; else missing.push(`${f}: ${rule.selector.slice(0, 80)} { ${d.prop}: ${d.value.slice(0, 80)} }`);
    });
  });
}
let jsMixes = 0;
for (const f of readdirSync(dir).filter(x => x.endsWith('.js'))) jsMixes += (readFileSync(join(dir, f), 'utf8').match(/color-mix\(/g) ?? []).length;

console.log(`[color-mix] CSS: ${dyn} color-mix declarations over var()/currentColor, ${covered} with the @supports-not fallback (${blocks} fallback blocks); ${literal} literal mixes left by the minifier; ${jsMixes} color-mix( in JS chunks (inline styles, no fallback)`);
if (missing.length) {
  console.error(`[color-mix] FAIL: ${missing.length} without a fallback:`);
  for (const m of missing.slice(0, 30)) console.error(`  ${m}`);
  process.exit(1);
}
