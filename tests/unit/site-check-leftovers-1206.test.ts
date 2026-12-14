/**
 * 0.8.365: the last site check's small things. The Encounter chip read 3.53:1 in the dark theme; in the light theme
 * every coloured chip was the same gray (`.theme-light .chip { color }` outranked `.chip--red` and the rest); "Post
 * yourself" drew the fallback blue of a token that does not exist (--accent-primary); the campaign settings toggles
 * were 22px tall; the wishlist (and pinboard) drawer titled the item group "Item" where the compendium says "Magic Items".
 *
 * Run: node --import tsx --test tests/unit/site-check-leftovers-1206.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { compendiumCategoryLabel } from '../../packages/client/src/utils/compendiumCategoryLabel.ts';

const read = (rel: string) => fs.readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const CSS = read('styles/main.css');

const hex = (h: string) => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const lum = (c: number[]) => { const [r, g, b] = c.map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
const ratio = (a: number[], b: number[]) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
const over = (fg: number[], a: number, bg: number[]) => fg.map((v, i) => v * a + bg[i] * (1 - a));
const mix = (a: number[], p: number, b: number[]) => a.map((v, i) => v * p + b[i] * (1 - p));

test('power-usage chips: mixed toward the ink, 4.5:1 or better in both themes; no light rule grays them', () => {
  assert.match(CSS, /\.chip--red \{ background: rgba\(217,91,91,0\.15\); color: color-mix\(in srgb, var\(--power-encounter\) 75%, var\(--chip-ink\)\); \}/);
  assert.match(CSS, /\.chip--green \{ background: rgba\(91,189,114,0\.15\); color: color-mix\(in srgb, var\(--power-at-will\) 75%, var\(--chip-ink\)\); \}/);
  assert.doesNotMatch(CSS, /^\.theme-light \.chip \{/m, 'the light-theme rule that outranked every coloured chip is gone');
  // dark: the Encounter red on its tint over the darkest card surface (#232323); light: on the light surface (#edeae4)
  const darkRed = ratio(mix(hex('#d95b5b'), 0.75, hex('#ffffff')), over(hex('#d95b5b'), 0.15, hex('#232323')));
  const lightRed = ratio(mix(hex('#c93535'), 0.75, hex('#1a1a1a')), over(hex('#c93535'), 0.1, hex('#edeae4')));
  const lightGreen = ratio(mix(hex('#2e8a46'), 0.75, hex('#1a1a1a')), over(hex('#2e8a46'), 0.1, hex('#edeae4')));
  for (const [n, r] of [['dark encounter', darkRed], ['light encounter', lightRed], ['light at-will', lightGreen]] as const) {
    assert.ok(r >= 4.5, `${n}: ${r.toFixed(2)}`);
  }
});

test('"Post yourself" uses the theme primary; toggles are 24px; the drawers say "Magic Items"', () => {
  const lfg = read('components/community/LfgBoard.vue');
  assert.match(lfg, /\.lfg-btn--primary \{ background: var\(--accent\); border-color: var\(--accent\); color: var\(--accent-ink\); \}/);
  for (const f of ['CampaignSettingsPanel', 'DiscordIntegrationPanel', 'HiddenItemsRevealPanel']) {
    const src = read(`components/campaign/${f}.vue`);
    assert.match(src, /width: 44px; height: 24px;/, f);
    assert.doesNotMatch(src, /height: 22px/, f);
  }
  assert.equal(compendiumCategoryLabel('item'), 'Magic Items');
  assert.equal(compendiumCategoryLabel('paragon-path'), 'Paragon Paths');
  assert.equal(compendiumCategoryLabel('something-new'), 'Something New');
  for (const f of ['WishlistDrawer', 'PinboardDrawer']) assert.match(read(`components/compendium/${f}.vue`), /const catLabel = compendiumCategoryLabel;/, f);
});
