/**
 * The HTML the server writes itself — character share cards (/c/:id), entry pages (/entry/:id) and homebrew entry
 * pages — escapes every stored value for the place it lands (packages/server/src/services/htmlEscape.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  escapeHtml, jsonForScript, httpUrlOrNull, replaceLiteral,
} from '../../packages/server/src/services/htmlEscape.ts';
import { characterSharePageHtml, characterSheetUrl, defaultShareImage } from '../../packages/server/src/services/sharePage.ts';
import { entryPageMeta, entryJsonLd, injectIntoShell, type SeoEntryRow } from '../../packages/server/src/services/entrySeo.ts';

// These checks pin the live site's own strings: the site's settings as production sets them (read on first use).
process.env.SITE_ORIGIN = 'https://heroic4e.com';

const NASTY = `</script><script>alert(1)</script>"' onmouseover="x" <img src=x onerror=alert(1)> $& $' $\` $1 &amp;`;

test('escapeHtml leaves no character that could open a tag or close an attribute', () => {
  const out = escapeHtml(NASTY);
  assert.doesNotMatch(out, /[<>"']/);
  assert.equal(escapeHtml('a & b'), 'a &amp; b');
  assert.equal(escapeHtml(null), '');
  assert.equal(escapeHtml(42), '42');
});

test('jsonForScript: the same JSON value, with nothing that can end a script element', () => {
  const value = { name: NASTY, sep: 'a\u2028b\u2029c', nested: ['</SCRIPT>', '<!--'] };
  const out = jsonForScript(value);
  assert.doesNotMatch(out, /[<>&\u2028\u2029]/);
  assert.deepEqual(JSON.parse(out), value);
});

test('httpUrlOrNull accepts web addresses only', () => {
  assert.equal(httpUrlOrNull('https://firebasestorage.googleapis.com/a.png'), 'https://firebasestorage.googleapis.com/a.png');
  for (const bad of ['javascript:alert(1)', ' JAVASCRIPT:alert(1)', 'data:image/png;base64,AA', '/x.png', '', null, 5]) {
    assert.equal(httpUrlOrNull(bad), null, String(bad));
  }
});

test('replaceLiteral never reads $-patterns in the replacement', () => {
  assert.equal(replaceLiteral('<title>x</title>', /<title>[^<]*<\/title>/, "<title>$' $& $`</title>"), "<title>$' $& $`</title>");
});

test('character share page: escaped title and description, web-only picture, no inline script', () => {
  const html = characterSharePageHtml({
    id: 'abcDEF1234', title: NASTY, description: NASTY, image: 'javascript:alert(1)',
  });
  assert.doesNotMatch(html, /<script/i, 'the forwarding is a meta refresh and a link, not a script');
  assert.doesNotMatch(html, /<img/i);
  assert.ok(!html.includes(NASTY));
  assert.ok(html.includes(`content="${defaultShareImage()}"`), 'a non-web picture falls back to the default card');
  assert.equal(defaultShareImage(), 'https://heroic4e.com/portraits/og-default.png');
  assert.ok(html.includes(`<meta http-equiv="refresh" content="0;url=${characterSheetUrl('abcDEF1234')}">`));
  assert.ok(html.includes(`<a href="${characterSheetUrl('abcDEF1234')}">`));
  const withPicture = characterSharePageHtml({ id: 'abcDEF1234', title: 't', description: 'd', image: 'https://x.example/p.png?a=1&b=2' });
  assert.ok(withPicture.includes('content="https://x.example/p.png?a=1&amp;b=2"'));
});

test('character share page: an odd id stays one encoded path segment', () => {
  assert.equal(characterSheetUrl('a"b</x>'), 'https://heroic4e.com/character/a%22b%3C%2Fx%3E');
  const html = characterSharePageHtml({ id: '"><script>', title: 't', description: 'd' });
  assert.doesNotMatch(html, /<script/i);
});

const SHELL = `<!doctype html><html><head><title>Heroic 4e</title>
<meta name="description" content="d" />
<meta property="og:title" content="t" />
<meta property="og:description" content="d" />
<meta property="og:type" content="website" />
<meta property="og:url" content="https://heroic4e.com/" />
<script type="module" crossorigin src="/assets/index-abc.js"></script>
</head><body><div id="app"></div></body></html>`;

const row: SeoEntryRow = {
  id: '00000000-0000-4000-8000-000000000000', internal_id: null, name: NASTY, category: 'power', level: 1,
  class_name: NASTY, power_usage: null, source_book: null, display_text: null, flavor: NASTY, short_description: null,
  fields: { Hit: NASTY, [NASTY]: 'v' }, description: `<p>${NASTY}</p>`, rules_text: null,
};

test('entry page: stored text in the title, description, body and JSON-LD stays text', () => {
  const html = injectIntoShell(SHELL, entryPageMeta(row));
  // Exactly the shell's own script plus the structured-data block: nothing from the entry became a script.
  const scripts = html.match(/<script\b[^>]*>/gi) ?? [];
  assert.deepEqual(scripts, ['<script type="module" crossorigin src="/assets/index-abc.js">', '<script type="application/ld+json">']);
  assert.doesNotMatch(html, /<img/i);
  assert.doesNotMatch(html, /onmouseover="x"/);
  // The structured data holds no raw "<" — so no "</script>" — and still parses to the entry's name.
  const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)![1];
  assert.doesNotMatch(ld, /</);
  const parsed = JSON.parse(ld) as Array<{ about?: { name: string } }>;
  assert.equal(parsed[0].about!.name, NASTY);
  // "$'" and friends in a name are printed, not expanded into copies of the page.
  assert.equal((html.match(/<html>/g) ?? []).length, 1);
  assert.equal((html.match(/<div id="app">/g) ?? []).length, 1);
});

test('entryJsonLd output is safe inside a script element', () => {
  const ld = entryJsonLd(row, NASTY, NASTY, 'https://heroic4e.com/entry/x');
  assert.doesNotMatch(ld, /[<>]/);
});
