/**
 * (FcZ2Nmr8): "Use gray for Dailies rather than Purple in character sheet." The table (PowerBar) drew dailies
 * gray, as the books print them; the sheets drew them with --accent-purple (not even the --power-daily token, which was
 * itself purple), the power cards with a hard-coded #5b3a8c, the print sheet with #663399 and the compendium with the
 * purple chip. Every daily colour now comes from two tokens: --power-daily (on-screen, per theme; the dark value is the
 * table's gray) and --power-daily-ink (the theme-independent darker gray for white surfaces: print, cards, stat blocks).
 *
 * Run: node --import tsx --test tests/unit/daily-power-colour-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = (rel: string) => fs.readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8');
const css = src('styles/main.css');

function lum(hex: string): number {
  const h = hex.replace('#', '');
  const [r, g, b] = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255)
    .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
function saturation(hex: string): number {
  const h = hex.replace('#', '');
  const v = [0, 2, 4].map(i => parseInt(h.slice(i, i + 2), 16) / 255);
  const max = Math.max(...v), min = Math.min(...v);
  return max === 0 ? 0 : (max - min) / max;
}
/** The value of `--name` in the first (dark :root) and second (.theme-light) declaration. */
function tokens(name: string): string[] {
  return [...css.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})`, 'g'))].map(m => m[1]);
}

test('--power-daily is gray in both themes; the dark value is the table\'s gray', () => {
  const [dark, light] = tokens('power-daily');
  assert.equal(dark.toLowerCase(), '#8a8f9c', 'the table (vtt/PowerBar.vue) draws dailies #8a8f9c');
  assert.ok(saturation(dark) < 0.15 && saturation(light) < 0.15, `${dark} ${light} must read as gray`);
  const ink = tokens('power-daily-ink')[0];
  assert.ok(ink && saturation(ink) < 0.15);
  assert.ok(!/#6b3fa0|#8b5cc7/i.test(css), 'the old purple values are gone');
});

test('readable on every surface, and told apart from encounter red in both themes', () => {
  const [dark, light] = tokens('power-daily');
  const [bgDark, bgLight] = tokens('bg-primary');
  const [surfDark, surfLight] = tokens('bg-surface');
  const [encDark, encLight] = tokens('power-encounter');
  for (const [fg, bg] of [[dark, bgDark], [dark, surfDark], [light, bgLight], [light, surfLight]]) {
    assert.ok(contrast(fg, bg) >= 4.5, `${fg} on ${bg}: ${contrast(fg, bg).toFixed(2)}`);
  }
  const ink = tokens('power-daily-ink')[0];
  assert.ok(contrast(ink, '#ffffff') >= 7, `ink on white: ${contrast(ink, '#ffffff').toFixed(2)}`);
  assert.ok(contrast('#ffffff', ink) >= 4.5, 'white header text on an ink card header');
  // Red is saturated; the daily gray is not — the two never share a hue the way purple and red did.
  assert.ok(saturation(encDark) - saturation(dark) > 0.4 && saturation(encLight) - saturation(light) > 0.4);
});

test('no daily selector outside the table draws purple or a hard-coded colour', () => {
  const files = [
    'pages/SheetResponsivePage.vue', 'pages/SheetClassicPage.vue', 'pages/SheetDensePage.vue', 'pages/SheetPrintPage.vue',
    'pages/SheetCustomPrintPage.vue', 'components/sheet/CharacterStatBlock.vue', 'components/PowerCard.vue',
    'components/session/PowerCardInteractive.vue', 'components/cards/PowerCardV3.vue', 'components/builder/PowerCardV3.vue',
    'components/builder/BuilderSummary.vue',
  ];
  for (const f of files) {
    const s = src(f);
    const style = s.includes('<style') ? s.slice(s.indexOf('<style')) : s;
    const rules = [...style.matchAll(/^\s*\.[^{}\n]*daily[^{}\n]*\{[^}]*\}/gim)].map(m => m[0]);
    assert.ok(rules.length > 0, `${f} has daily rules`);
    for (const r of rules) {
      assert.ok(!/purple|#[0-9a-f]{3,6}\b|rgba?\(/i.test(r), `${f}: ${r}`);
      assert.match(r, /var\(--power-daily(-ink)?\)/, `${f}: ${r}`);
    }
  }
  for (const f of ['components/EntryCard.vue', 'pages/ClassHubPage.vue', 'pages/EntryDetailPage.vue', 'components/builder/BuilderSummary.vue']) {
    assert.ok(!/Daily'\)\) return '(chip )?chip--purple'/.test(src(f)), f);
  }
  assert.match(css, /\.chip--daily \{[^}]*var\(--power-daily\)/);
});

test('the table and the campaign pages draw dailies with the token too (lane L: the drawer was the last purple)', () => {
  const dirs = ['components/vtt', 'components/campaign'];
  const root = new URL('../../packages/client/src/', import.meta.url);
  for (const d of dirs) {
    for (const f of fs.readdirSync(new URL(d + '/', root)).filter(n => n.endsWith('.vue'))) {
      const s = src(`${d}/${f}`);
      const style = s.includes('<style') ? s.slice(s.indexOf('<style')) : '';
      for (const m of style.matchAll(/^\s*\.[^{}\n]*daily[^{}\n]*\{[^}]*\}/gim)) {
        const r = m[0];
        if (!/color|background|border/i.test(r)) continue;
        assert.ok(!/purple|#[0-9a-f]{3,6}\b|rgba?\(/i.test(r), `${d}/${f}: ${r.trim()}`);
        assert.match(r, /var\(--power-daily(-ink)?\)/, `${d}/${f}: ${r.trim()}`);
      }
    }
  }
  assert.doesNotMatch(src('components/vtt/CharacterDrawer.vue'), /accent-purple/, 'the drawer has no purple left');
  assert.match(src('components/vtt/PowerCardsPanel.vue'), /'daily': 'var\(--power-daily\)'/, 'the Cards panel\'s daily dot is the token');
});
