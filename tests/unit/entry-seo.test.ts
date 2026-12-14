/**
 * Server-rendered entry pages (0.8.310, Search Console 2026-09-19):
 * the shell an /entry/<id> request answers with carries the entry's own
 * title, description, canonical (uuid spelling), JSON-LD and a plain body;
 * a missing entry gets a noindex title and no canonical.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  entryPageMeta, injectIntoShell, missingEntryMeta, stripHtml, snippet, type SeoEntryRow,
} from '../../packages/server/src/services/entrySeo.ts';

// These checks pin the live site's own strings: the site's settings as production sets them (read on first use).
process.env.SITE_ORIGIN = 'https://heroic4e.com';

const SHELL = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>D&D 4e Character Builder, Compendium & VTT — Heroic 4e</title>
    <meta name="description" content="Free online D&D 4th Edition character builder." />
    <meta property="og:type" content="website" />
    <meta property="og:site_name" content="Heroic 4e" />
    <meta property="og:title" content="Heroic 4e" />
    <meta property="og:description" content="Character builder." />
    <meta property="og:url" content="https://heroic4e.com/" />
    <meta name="twitter:card" content="summary" />
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
  </head>
  <body>
    <div id="app"></div>
  </body>
</html>`;

const power: SeoEntryRow = {
  id: '3b7d4f30-bd20-4466-a00b-8dded8b5ecf6',
  internal_id: 'ID_FMP_POWER_2209',
  name: 'Two-Fanged Strike',
  category: 'power',
  level: 1,
  class_name: 'Ranger',
  power_usage: 'Encounter',
  source_book: "Player's Handbook",
  display_text: 'Ranger Attack 1',
  flavor: 'You sink two arrows or both of your blades into the flesh of your enemy.',
  short_description: null,
  fields: {
    Hit: '1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged) per attack.',
    Class: 'ID_FMP_CLASS_5',
    Level: '1',
    Attack: 'Strength vs. AC (melee) or Dexterity vs. AC (ranged), two attacks',
    Target: 'One creature',
    Display: 'Ranger Attack 1',
    Keywords: 'Martial, Weapon',
    ' Whirling Slayer': 'The number of squares you shift equals your Dexterity modifier.',
  },
  description: '',
  rules_text: null,
};

test('entry meta: title mirrors the client format, description carries the byline, canonical is the uuid', () => {
  const m = entryPageMeta(power);
  assert.equal(m.title, 'Two-Fanged Strike — D&D 4e Power | Heroic 4e');
  assert.ok(m.description.startsWith("Level 1 · Ranger · Encounter · Player's Handbook — "), m.description);
  assert.equal(m.canonical, 'https://heroic4e.com/entry/3b7d4f30-bd20-4466-a00b-8dded8b5ecf6');
});

test('entry meta: the body prints the card lines in card order and skips id fields', () => {
  const m = entryPageMeta(power);
  assert.ok(m.bodyHtml.includes('<h1>Two-Fanged Strike</h1>'));
  const dtOrder = [...m.bodyHtml.matchAll(/<dt>([^<]*)<\/dt>/g)].map(x => x[1]);
  assert.deepEqual(dtOrder.slice(0, 4), ['Keywords', 'Target', 'Attack', 'Hit']);
  assert.ok(dtOrder.includes('Whirling Slayer'), 'build-rider field is printed, trimmed');
  assert.ok(!dtOrder.includes('Class') && !dtOrder.includes('Display') && !dtOrder.includes('Level'));
  assert.ok(m.bodyHtml.includes('href="https://heroic4e.com/compendium/power"'));
});

test('entry meta: JSON-LD is a WebPage plus breadcrumbs, with no raw < inside the script', () => {
  const m = entryPageMeta(power);
  const parsed = JSON.parse(m.jsonLd);
  assert.equal(parsed[0]['@type'], 'WebPage');
  assert.equal(parsed[1]['@type'], 'BreadcrumbList');
  assert.equal(parsed[1].itemListElement[3].name, 'Two-Fanged Strike');
  assert.ok(!/<(?!\\u003c)/.test(m.jsonLd));
});

test('monster description HTML is flattened to prose for the description and the body', () => {
  const monster: SeoEntryRow = {
    ...power, id: '0e1281d3-617f-4dea-a8b8-d87da9324b72', internal_id: 'sheepy_monster_1', name: 'Nothic Eye of Vecna',
    category: 'monster', level: 22, class_name: null, power_usage: null, source_book: 'Monster Manual 2',
    display_text: null, flavor: null, short_description: null,
    fields: { ID: 'x', Name: 'Nothic Eye of Vecna', Size: 'Medium', Level: '22', GroupRole: 'Leader' },
    description: '<h1 class=monster>Nothic Eye of Vecna<br><span class=type>Medium aberrant humanoid</span></h1><p class=flavor><b>Initiative</b> +18 &amp; more</p>',
  };
  const m = entryPageMeta(monster);
  assert.equal(m.title, 'Nothic Eye of Vecna — D&D 4e Monster | Heroic 4e');
  assert.ok(!m.description.includes('<'), m.description);
  assert.ok(m.description.includes('Level 22 · Monster Manual 2 — '));
  assert.ok(m.bodyHtml.includes('Medium aberrant humanoid'));
  assert.ok(m.bodyHtml.includes('Initiative +18 &amp; more'), 'entities are decoded then re-escaped once');
});

test('injectIntoShell replaces the head anchors, adds the canonical and JSON-LD, fills #app', () => {
  const m = entryPageMeta(power);
  const html = injectIntoShell(SHELL, m);
  // The title element is HTML-escaped: `D&amp;D` is how a browser is told to show "D&D".
  assert.ok(html.includes('<title>Two-Fanged Strike — D&amp;D 4e Power | Heroic 4e</title>'));
  assert.equal((html.match(/<title>/g) ?? []).length, 1);
  assert.ok(html.includes('<link rel="canonical" href="https://heroic4e.com/entry/3b7d4f30-bd20-4466-a00b-8dded8b5ecf6" />'));
  assert.ok(html.includes('<meta property="og:url" content="https://heroic4e.com/entry/3b7d4f30-bd20-4466-a00b-8dded8b5ecf6" />'));
  assert.ok(html.includes('<meta property="og:type" content="article" />'));
  assert.ok(html.includes('<script type="application/ld+json">'));
  assert.ok(html.includes('<div id="app"><main'));
  assert.ok(html.includes('src="/assets/index-abc.js"'), 'the bundle script survives');
  assert.ok(!html.includes('noindex'));
});

test('a missing entry: noindex, no canonical, honest title; the bundle still loads so Vue can show its own not-found', () => {
  const html = injectIntoShell(SHELL, { ...missingEntryMeta(), ogType: 'website' });
  assert.ok(html.includes('<title>Entry not found | Heroic 4e</title>'));
  assert.ok(html.includes('<meta name="robots" content="noindex" />'));
  assert.ok(!html.includes('rel="canonical"'));
  assert.ok(!html.includes('og:url'));
  assert.ok(html.includes('src="/assets/index-abc.js"'));
});

test('injectIntoShell tolerates a shell without the anchors', () => {
  const bare = '<html><head></head><body><div id="app"></div></body></html>';
  const html = injectIntoShell(bare, entryPageMeta(power));
  assert.ok(html.includes('<title>Two-Fanged Strike'));
  assert.ok(html.includes('rel="canonical"'));
});

test('stripHtml and snippet', () => {
  assert.equal(stripHtml('<p>a<br>b</p>  <b>c</b> &amp; d'), 'a b c & d');
  assert.equal(snippet('x'.repeat(300), 'fb', 50).length, 50);
  assert.equal(snippet('   ', 'fallback'), 'fallback');
});
