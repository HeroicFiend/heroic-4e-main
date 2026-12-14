import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseWikiText, parseInline, extractWikiLinks, applyAutoLinks, type AutoLinkRule } from '../../packages/client/src/utils/wikiText.ts';

/** The [[linked notes]] tokenizer — segments only, never HTML. */

test('links: bare, labeled, and mixed with text', () => {
  const inline = parseInline('The party met [[Kavarr]] near [[Winterhaven|the keep]].');
  assert.deepEqual(inline, [
    { type: 'text', text: 'The party met ' },
    { type: 'link', target: 'Kavarr', label: 'Kavarr' },
    { type: 'text', text: ' near ' },
    { type: 'link', target: 'Winterhaven', label: 'the keep' },
    { type: 'text', text: '.' },
  ]);
});

test('bold and italic parse; unterminated markers stay literal', () => {
  assert.deepEqual(parseInline('**bold** and *ital* and *loose'), [
    { type: 'bold', text: 'bold' },
    { type: 'text', text: ' and ' },
    { type: 'italic', text: 'ital' },
    { type: 'text', text: ' and *loose' },
  ]);
});

test('blocks: headings, bullets fold, prose lines stay separate paragraphs', () => {
  const blocks = parseWikiText('# The Keep\nFirst line.\nSecond line.\n\n- one\n- two\n## After');
  assert.deepEqual(blocks.map(b => b.type), ['heading', 'paragraph', 'paragraph', 'bullets', 'heading']);
  const bullets = blocks[3] as Extract<typeof blocks[number], { type: 'bullets' }>;
  assert.equal(bullets.items.length, 2);
});

test('HTML never survives as anything but text (safety by construction)', () => {
  const inline = parseInline('<script>alert(1)</script> [[Real Page]]');
  assert.equal(inline[0].type, 'text');
  assert.equal((inline[0] as { text: string }).text, '<script>alert(1)</script> ');
  assert.equal(inline[1].type, 'link');
});

test('extractWikiLinks dedupes case-insensitively, keeps first casing, ignores labels', () => {
  assert.deepEqual(
    extractWikiLinks('[[Kavarr]] met [[kavarr|him]] at [[The Keep|home]]'),
    ['Kavarr', 'The Keep'],
  );
});

// ── Auto-link pass ─────────────────────────────────────────────

const links = (blocks: ReturnType<typeof parseWikiText>) =>
  blocks.flatMap(b => (b.type === 'bullets' ? b.items.flat() : b.inline))
    .filter(s => s.type === 'link');

test('auto-links a plain wiki name case-insensitively, once per text', () => {
  const rules: AutoLinkRule[] = [{ name: 'Kavarr', caseSensitive: false }];
  const out = applyAutoLinks(parseWikiText('kavarr was here. Later, Kavarr left.'), rules);
  const ls = links(out);
  assert.equal(ls.length, 1);
  assert.equal(ls[0].target, 'Kavarr');
  assert.equal(ls[0].label, 'kavarr'); // original text preserved as label
});

test('compendium terms match exact-case only ("sleep" never links)', () => {
  const rules: AutoLinkRule[] = [{ name: 'Sleep', caseSensitive: true, fixed: { kind: 'compendium', id: 'x' } }];
  assert.equal(links(applyAutoLinks(parseWikiText('they went to sleep at dawn'), rules)).length, 0);
  const hit = links(applyAutoLinks(parseWikiText('the wizard cast Sleep at dawn'), rules));
  assert.equal(hit.length, 1);
  assert.deepEqual(hit[0].fixed, { kind: 'compendium', id: 'x' });
});

test('longest name wins; word boundaries hold; explicit [[links]] suppress re-linking', () => {
  const rules: AutoLinkRule[] = [
    { name: 'Winter Wolf', caseSensitive: true, fixed: { kind: 'compendium', id: 'w' } },
    { name: 'Winter', caseSensitive: true, fixed: { kind: 'compendium', id: 'v' } },
  ];
  const ls = links(applyAutoLinks(parseWikiText('A Winter Wolf howled. Winterhaven slept.'), rules));
  assert.equal(ls.length, 1); // Winterhaven must NOT match Winter (boundary)
  assert.equal(ls[0].target, 'Winter Wolf');

  const explicit = applyAutoLinks(
    parseWikiText('[[Kavarr]] spoke. Kavarr left.'),
    [{ name: 'Kavarr', caseSensitive: false }],
  );
  assert.equal(links(explicit).length, 1); // only the explicit one
});

test('degenerate inputs stay calm', () => {
  assert.deepEqual(parseWikiText(''), []);
  assert.deepEqual(parseWikiText('\n\n\n'), []);
  assert.deepEqual(parseInline('[[]] [[|x]] **'), [{ type: 'text', text: '[[]] [[|x]] **' }]);
});
