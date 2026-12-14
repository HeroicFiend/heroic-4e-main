/**
 * 0.8.363 verify lane (Discord D-3 "I can't find the table"): the campaign page's one big "Open the table"
 * was white on the dark theme's gold (#c4a35a) — 2.4:1, and 1.9:1 hovered (the hover lightened the gold under white).
 * It now uses the ink the site's gold buttons use (--accent-ink: #111 dark, #fff light) and a hover that moves the gold
 * away from the ink. Measured in a headless browser by scripts/qa-tmp/r363/v2-item14-button-contrast.mjs:
 * dark 7.85:1 / 9.33:1 hovered, light 4.83:1 / 4.58:1 hovered.
 *
 * Run: node --import tsx --test tests/unit/open-table-button-ink-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const vue = fs.readFileSync('packages/client/src/pages/CampaignDashboardPage.vue', 'utf8');
const css = fs.readFileSync('packages/client/src/styles/main.css', 'utf8');

const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = (rgb: number[]) => { const [r, g, b] = rgb.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

test('the primary button reads the accent ink, at rest and hovered', () => {
  assert.match(vue, /\.action-btn--primary \{ background: var\(--accent\); border-color: var\(--accent\); color: var\(--accent-ink\);/);
  assert.match(vue, /\.action-btn--primary:hover \{ background: var\(--accent\); color: var\(--accent-ink\); filter: brightness\(1\.1\); \}/);
  assert.match(vue, /:root\.theme-light \.action-btn--primary:hover \{ filter: brightness\(0\.9\); \}/);
  assert.doesNotMatch(vue, /\.action-btn--primary \{[^}]*color: #fff/);
});

test('the theme tokens give at least 4.5:1 (dark gold under #111, light gold under #fff)', () => {
  const dark = css.slice(0, css.indexOf(':root.theme-light'));
  const light = css.slice(css.indexOf(':root.theme-light'));
  const tok = (block: string, name: string) => (new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`).exec(block) ?? [])[1];
  const darkGold = tok(dark, '--accent-gold'), darkInk = tok(dark, '--accent-ink');
  const lightGold = tok(light, '--accent-gold'), lightInk = tok(light, '--accent-ink');
  assert.ok(darkGold && darkInk && lightGold && lightInk, JSON.stringify({ darkGold, darkInk, lightGold, lightInk }));
  assert.ok(ratio(hex(darkGold!), hex(darkInk!)) >= 4.5, `dark ${ratio(hex(darkGold!), hex(darkInk!))}`);
  assert.ok(ratio(hex(lightGold!), hex(lightInk!)) >= 4.5, `light ${ratio(hex(lightGold!), hex(lightInk!))}`);
  assert.ok(ratio(hex(darkGold!), [255, 255, 255]) < 3, 'white on the dark gold is what it was');
});
