/**
 * 0.8.353 (O-OPS-C): Safari 16.0–16.1 has no color-mix(). The PostCSS plugin adds an
 * `@supports not (color: color-mix(in srgb, currentColor, transparent))` copy of each rule that mixes a CSS variable,
 * with each mix replaced by its larger component (text never falls back to transparent).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import postcss from 'postcss';
import colorMixFallback, { FALLBACK_CONDITION, fallbackValue, pickFallback } from '../../packages/client/scripts/postcss-color-mix-fallback.mjs';

const run = async (css: string) => (await postcss([colorMixFallback()]).process(css, { from: undefined })).css;

test('pickFallback: the larger share wins; missing shares fill to 100; ties take the first', () => {
  assert.equal(pickFallback('in srgb, var(--accent) 20%, transparent'), 'transparent');
  assert.equal(pickFallback('in srgb, var(--accent) 60%, var(--bg)'), 'var(--accent)');
  assert.equal(pickFallback('in srgb, var(--accent), var(--bg) 70%'), 'var(--bg)');
  assert.equal(pickFallback('in srgb, var(--a), var(--b)'), 'var(--a)');
  assert.equal(pickFallback('in srgb, 30% var(--a), var(--b)'), 'var(--b)');
  assert.equal(pickFallback('in srgb, var(--role) 60%, var(--chip-ink, #fff)'), 'var(--role)');
  assert.equal(pickFallback('in srgb, var(--a) 40%, var(--b, rgb(1, 2, 3))'), 'var(--b, rgb(1, 2, 3))');
});

test('pickFallback: text-like properties never fall back to transparent', () => {
  assert.equal(pickFallback('in srgb, var(--text) 40%, transparent', 'color'), 'var(--text)');
  assert.equal(pickFallback('in srgb, var(--text) 40%, transparent', 'fill'), 'var(--text)');
  assert.equal(pickFallback('in srgb, var(--text) 40%, transparent', 'background'), 'transparent');
  assert.equal(pickFallback('in srgb, transparent, transparent', 'color'), 'transparent');
});

test('fallbackValue: only the color-mix calls change; nested calls inside out; literal mixes left to the minifier', () => {
  assert.equal(fallbackValue('1px solid color-mix(in srgb, var(--accent) 35%, transparent)', 'border'), '1px solid transparent');
  assert.equal(fallbackValue('0 0 0 2px color-mix(in srgb, var(--accent) 70%, transparent), inset 0 1px red', 'box-shadow'),
    '0 0 0 2px var(--accent), inset 0 1px red');
  assert.equal(fallbackValue('color-mix(in srgb, color-mix(in srgb, var(--a) 80%, white) 30%, var(--b))', 'background'), 'var(--b)');
  assert.equal(fallbackValue('color-mix(in srgb, color-mix(in srgb, var(--a) 80%, white) 70%, var(--b))', 'background'), 'var(--a)');
  assert.equal(fallbackValue('color-mix(in srgb, #3a9f5a 30%, transparent)', 'background'), null, 'literal: the minifier lowers it');
  assert.equal(fallbackValue('linear-gradient(color-mix(in srgb, #fff 10%, transparent), color-mix(in srgb, var(--x) 90%, black))', 'background'),
    'linear-gradient(color-mix(in srgb, #fff 10%, transparent), var(--x))');
  assert.equal(fallbackValue('color-mix(in srgb, currentColor 28%, transparent)', 'border-color'), 'transparent');
  assert.equal(fallbackValue('var(--accent)', 'color'), null);
  assert.equal(fallbackValue('color-mix(in srgb, var(--a))', 'color'), null, 'malformed: left alone');
});

test('the plugin: one @supports-not block after each rule, inside the same @media, !important kept, keyframes skipped', async () => {
  const out = await run(`
.a { color: red; background: color-mix(in srgb, var(--accent) 12%, transparent); border: 1px solid color-mix(in srgb, var(--accent) 35%, var(--bg)) !important; }
.b { background: color-mix(in srgb, #123456 50%, transparent); }
@media (max-width: 767px) { .c > .d { color: color-mix(in srgb, var(--text) 40%, transparent); } }
@keyframes pulse { from { background: color-mix(in srgb, var(--accent) 30%, transparent); } }
:root { --tint: color-mix(in srgb, var(--accent) 20%, var(--bg-primary)); }
`);
  const blocks = out.match(/@supports not \(color: color-mix\(in srgb, currentColor, transparent\)\)/g) ?? [];
  assert.equal(blocks.length, 3, out);
  assert.match(out, /\.a \{ color: red;[^}]*\}\n?@supports not \(color: color-mix\(in srgb, currentColor, transparent\)\) \{\s*\.a \{\s*background: transparent;\s*border: 1px solid var\(--bg\) !important;?\s*\}/);
  assert.match(out, /@media \(max-width: 767px\) \{ \.c > \.d \{[^}]*\}\s*@supports not[^{]*\{\s*\.c > \.d \{\s*color: var\(--text\);?\s*\}\s*\}\s*\}/);
  assert.match(out, /@supports not[^{]*\{\s*:root \{\s*--tint: var\(--bg-primary\);?\s*\}/);
  assert.doesNotMatch(out, /\.b \{[^}]*\}\s*@supports/, 'a literal mix gets no block');
  assert.doesNotMatch(out.slice(out.indexOf('@keyframes')), /@supports[^}]*from/, 'nothing inside keyframes');
  assert.equal(FALLBACK_CONDITION, 'not (color: color-mix(in srgb, currentColor, transparent))');
  // idempotent: a second pass adds nothing
  const twice = (await postcss([colorMixFallback()]).process(out, { from: undefined })).css;
  assert.equal((twice.match(/@supports not/g) ?? []).length, 3);
});

test('Vite picks the plugin up from packages/client/postcss.config.mjs', () => {
  const cfg = readFileSync(new URL('../../packages/client/postcss.config.mjs', import.meta.url), 'utf8');
  assert.match(cfg, /colorMixFallback\(\)/);
  const vite = readFileSync(new URL('../../packages/client/vite.config.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(vite, /postcss\s*:/, 'an inline css.postcss in vite.config.ts would stop Vite reading postcss.config.mjs');
});

test('the session HUD HP tint: color-mix where supported, a 3px full-colour line where not', async () => {
  const { hpStripStyle, supportsColorMix } = await import('../../packages/client/src/utils/hpStripStyle.js');
  assert.equal(hpStripStyle('var(--accent-gold)', 40, true),
    'background: linear-gradient(to right, color-mix(in srgb, var(--accent-gold) 30%, transparent) 40%, transparent 40%)');
  const old = hpStripStyle('var(--accent-gold)', 40, false);
  assert.doesNotMatch(old, /color-mix/);
  assert.match(old, /var\(--accent-gold\) 40%, transparent 40%\) bottom \/ 100% 3px no-repeat$/);
  assert.equal(supportsColorMix(), true, 'no CSS object under Node: keep the current behaviour');
  const hud = readFileSync(new URL('../../packages/client/src/components/session/SessionHud.vue', import.meta.url), 'utf8');
  assert.match(hud, /hpStripStyle\(live\.hpColor\.value, live\.hpPercent\.value\)/);
  assert.ok(!hud.slice(0, hud.indexOf('</script>')).includes('color-mix('), 'no inline color-mix() left in the HUD script');
});
