/**
 * Update 2 (D): the whole-site cohesion pass — source pins for what the browser tour measures
 * (scripts/qa-tmp/u2-site-tour.mjs, u2-contact-sheet.mjs).
 *
 * Run: node --import tsx --test tests/unit/u2-site-cohesion.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';

const read = (p: string): string => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('Update 2 (D6) — the footer is the end of the page, not a band pinned under it', () => {
  const layout = read('packages/client/src/layouts/AppLayout.vue');
  it('it is inside the scrolling column, after the page, behind a spacer that grows', () => {
    const at = layout.indexOf('<div class="page-content">');
    const end = layout.indexOf('</main>', at);
    const column = layout.slice(at, end);
    assert.match(column, /<\/router-view>[\s\S]*<template v-if="showFooter">\s*<div class="page-end" aria-hidden="true"><\/div>\s*<AppFooter \/>\s*<\/template>\s*<\/div>/);
    assert.match(layout, /<AppFooter \/>\s*<\/template>\s*<\/div>\s*<\/main>/, 'the column closes after it: it is not a sibling of the column any more');
  });
  it('the column is a flex column; the page keeps a block\'s width in it', () => {
    assert.match(layout, /\.page-content \{[^}]*--page-pad: var\(--space-6\);\s*padding: var\(--page-pad\);[^}]*display: flex;\s*flex-direction: column;/);
    assert.match(layout, /\.page-content > :deep\(\*\) \{ flex: 0 0 auto; width: 100%; min-width: 0; \}/);
    assert.match(layout, /\.page-content > \.page-end \{ flex: 1 0 var\(--page-pad\); width: auto; \}/);
    assert.match(layout, /margin: 0 calc\(-1 \* var\(--page-pad\)\) calc\(-1 \* var\(--page-pad\)\);/);
  });
  it('the narrower screens change the padding through the one variable (the footer\'s bleed follows it)', () => {
    assert.match(layout, /\.page-content \{ --page-pad: var\(--space-3\); \}/);
    assert.match(layout, /\.page-content \{ --page-pad: var\(--space-2\); \}/);
    assert.doesNotMatch(layout, /\.page-content \{ padding: var\(--space-[23]\); \}/);
  });
  it('the tool surfaces have none: the builder and the map editor at every size, the table, messages', () => {
    assert.match(layout, /\.is-map-editor \.app-footer, \.is-map-editor \.page-end,\s*\.is-builder-v3 \.app-footer, \.is-builder-v3 \.page-end \{ display: none; \}/);
    assert.match(layout, /const showFooter = computed\(\(\) => route\.name !== 'admin-bug-reports' && route\.name !== 'messages' && route\.name !== 'vtt'\);/);
    // …and those two keep the block column they were laid out for.
    assert.match(layout, /\.is-builder-v3 \.page-content \{\s*display: block;/);
    assert.match(layout, /\.is-map-editor \.page-content \{\s*display: block;/);
  });
});

// ── Update 2 (D4): the element that scrolls the page ───────────────────────────────────────────────────────────
import { pickScroller } from '../../packages/client/src/utils/pageScroller.js';

describe('Update 2 (D4) — the compendium list scrolls on a phone as it does on a desktop', () => {
  it('the scroller is the first element that scrolls its content', () => {
    // A desktop: the page column scrolls.
    assert.equal(pickScroller([{ el: 'page-content', overflowY: 'auto' }, { el: 'app-main', overflowY: 'hidden' }]), 'page-content');
    // A phone: the column is as tall as its content (overflow visible); its parent scrolls.
    assert.equal(pickScroller([{ el: 'page-content', overflowY: 'visible' }, { el: 'app-main', overflowY: 'auto' }]), 'app-main');
    assert.equal(pickScroller([null, { el: 'app-main', overflowY: 'scroll' }]), 'app-main');
    assert.equal(pickScroller([{ el: 'page-content', overflowY: 'hidden' }, undefined]), null);
  });
  it('the compendium page asks for it — never for `.page-content` by name', () => {
    const page = read('packages/client/src/pages/CompendiumPage.vue');
    assert.doesNotMatch(page, /querySelector\('\.page-content'\)/);
    assert.match(page, /const scrollRoot = pageScroller\(\);/);
    assert.match(page, /const phoneLayout = useMediaQuery\('\(max-width: 767px\)'\);\nwatch\(phoneLayout, \(\) => \{ void nextTick\(bindScrollContainer\); \}\);/);
    assert.match(page, /onBeforeRouteLeave\(\(\) => \{\s*\/\/[^\n]*\n\s*const c = pageScroller\(\);/);
  });
});

// ── Update 2 (D6): the one glyph element ────────────────────────────────────────────────────────────────────────
import { GLYPHS, PICTOGRAPH_GLYPH, glyphName, splitGlyphLabel } from '../../packages/client/src/components/ui/glyphs.js';

function vueFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(f => (f.isDirectory() ? vueFiles(`${dir}/${f.name}`) : f.name.endsWith('.vue') ? [`${dir}/${f.name}`] : []));
}
const templateOf = (src: string): string => (/<template>([\s\S]*)<\/template>/.exec(src)?.[1] ?? '').replace(/<!--[\s\S]*?-->/g, '');

describe('Update 2 (D6) — small icons are one element drawing one icon set', () => {
  it('every pictograph in the table names a glyph the table has', () => {
    for (const [p, name] of Object.entries(PICTOGRAPH_GLYPH)) assert.ok(name in GLYPHS, `${p} → ${name}`);
    assert.ok(Object.keys(GLYPHS).length >= 150);
  });
  it('a key is a glyph name or a pictograph (with or without its variation selector); anything else is null', () => {
    assert.equal(glyphName('swords'), 'swords');
    assert.equal(glyphName('\u2694'), 'swords');
    assert.equal(glyphName('\u2694\uFE0F'), 'swords');
    assert.equal(glyphName(' \u{1F3B2} '), 'dices');
    assert.equal(glyphName('Aa'), null);
    assert.equal(glyphName(''), null);
    assert.equal(glyphName(null), null);
  });
  it('a label that begins with a pictograph splits into its glyph and its words', () => {
    assert.deepEqual(splitGlyphLabel('\u2694 Attack'), { glyph: 'swords', text: 'Attack' });
    assert.deepEqual(splitGlyphLabel('\u{1F512}\uFE0F Locked door'), { glyph: 'lock', text: 'Locked door' });
    assert.equal(splitGlyphLabel('Attack'), null);
    assert.equal(splitGlyphLabel(''), null);
  });
  it('every glyph a template names exists (a name the table lacks would be drawn as its own letters)', () => {
    const missing: string[] = [];
    for (const f of vueFiles('packages/client/src')) {
      const tpl = templateOf(fs.readFileSync(f, 'utf8'));
      for (const m of tpl.matchAll(/<UiGlyph\b[^>]*?\sname="([a-z0-9-]+)"/g)) if (!(m[1] in GLYPHS)) missing.push(`${f}: ${m[1]}`);
      for (const m of tpl.matchAll(/<UiGlyph\b[^>]*?:name="([^"]+)"/g)) for (const lit of m[1].matchAll(/'([a-z0-9-]+)'/g)) {
        // Only the string literals in a branch position (after ? or :) are glyph names.
        const before = m[1].slice(0, lit.index).trimEnd();
        if (/[?:(]$/.test(before) && !(lit[1] in GLYPHS)) missing.push(`${f}: ${lit[1]}`);
      }
      for (const m of tpl.matchAll(/<UiGlyph\b[^>]*?:glyph="[^"]*\?\?\s*'([a-z0-9-]+)'"/g)) if (!(m[1] in GLYPHS)) missing.push(`${f}: ${m[1]}`);
    }
    assert.deepEqual(missing, []);
  });
  it('no template draws a pictograph the table knows as text any more', () => {
    const left: string[] = [];
    // (The table also holds plain symbols a menu may use as an icon — a plus-minus, a lozenge; in running text those are text.)
    const known = new RegExp(`[${Object.keys(PICTOGRAPH_GLYPH).filter(k => /\p{Extended_Pictographic}/u.test(k)).join('')}]`, 'u');
    for (const f of vueFiles('packages/client/src')) {
      const tpl = templateOf(fs.readFileSync(f, 'utf8'));
      // Text between tags only (attributes and expressions are not drawn as icons).
      for (const m of tpl.matchAll(/>([^<>{}]+)</g)) if (known.test(m[1]) && !/<option\b[^>]*$/.test(tpl.slice(Math.max(0, (m.index ?? 0) - 200), m.index))) left.push(`${f}: ${m[1].trim().slice(0, 40)}`);
    }
    assert.deepEqual(left, []);
  });
  it('the element is registered on the app and known to the template type-checker', () => {
    assert.match(read('packages/client/src/main.ts'), /app\.component\('UiGlyph', UiGlyph\);/);
    assert.match(read('packages/client/src/global-components.d.ts'), /UiGlyph: typeof UiGlyph;/);
  });
});
