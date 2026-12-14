/**
 * 0.8.363 verify lane (FcZ2Nmr8): measured in a browser, the compendium's Daily chip (12px text) read 3.9:1
 * in the dark theme: the plain --power-daily gray on its own 15% tint over a compendium card (#232323). In the light
 * theme it was not the daily gray at all: `.theme-light .chip` sets --text-secondary and outranks `.chip--daily`.
 * The chip's text is now the daily gray nudged 15% toward --chip-ink (the ability chips' pattern) in both themes.
 * The headless probe scripts/qa-tmp/r363/v2-item08-basic-daily.mjs measures every daily surface in both themes.
 *
 * Run: node --import tsx --test tests/unit/daily-chip-contrast-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const css = fs.readFileSync('packages/client/src/styles/main.css', 'utf8');
const hex = (h: string) => [0, 2, 4].map(i => parseInt(h.replace('#', '').slice(i, i + 2), 16));
const lum = (rgb: number[]) => {
  const [r, g, b] = rgb.map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const mix = (a: number[], b: number[], wa: number) => a.map((v, i) => v * wa + b[i] * (1 - wa));
const over = (fg: number[], alpha: number, bg: number[]) => mix(fg, bg, alpha);
const tokens = (name: string) => [...css.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{3,6})`, 'g'))].map(m => m[1]);

test('the daily chip text is the daily gray mixed toward --chip-ink, in both themes', () => {
  assert.match(css, /\n\.chip--daily \{ background: rgba\(138,143,156,0\.15\); color: color-mix\(in srgb, var\(--power-daily\) 85%, var\(--chip-ink\)\); \}/);
  assert.match(css, /\.theme-light \.chip--daily \{ background: rgba\(77,80,89,0\.1\); color: color-mix\(in srgb, var\(--power-daily\) 85%, var\(--chip-ink\)\); \}/);
});

test('4.5:1 on a compendium card in both themes (the card colours measured in the browser)', () => {
  const [dailyDark, dailyLight] = tokens('power-daily').map(hex);
  const inkDark = [255, 255, 255];
  const inkLight = hex('#1a1a1a');
  const cardDark = hex('#232323');
  const cardLight = hex('#edeae4');
  const chipDark = over([138, 143, 156], 0.15, cardDark);
  const chipLight = over([77, 80, 89], 0.1, cardLight);
  assert.ok(ratio(dailyDark, chipDark) < 4.5, 'the plain token on the tint was the failure');
  assert.ok(ratio(mix(dailyDark, inkDark, 0.85), chipDark) >= 4.5, `dark ${ratio(mix(dailyDark, inkDark, 0.85), chipDark).toFixed(2)}`);
  assert.ok(ratio(mix(dailyLight, inkLight, 0.85), chipLight) >= 4.5, `light ${ratio(mix(dailyLight, inkLight, 0.85), chipLight).toFixed(2)}`);
});
