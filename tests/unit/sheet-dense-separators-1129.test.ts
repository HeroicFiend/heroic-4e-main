/**
 * (Discord): the Dense sheet's third column ran feats, racial traits and class features together with
 * nothing between them. Every inline list in that column (`.ds-items`) now renders each entry as a name plus a
 * trailing pipe, the last one without, and no entry breaks in the middle of a name. Pinned on the page's source.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../packages/client/src/pages/SheetDensePage.vue', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

test('every inline item list wraps its entries with a separator', () => {
  const lists = src.match(/<div class="ds-items">/g)?.length ?? 0;
  const entries = src.match(/class="ds-entry"><button[^\n]*?<span class="ds-sep" aria-hidden="true">\|<\/span><\/span>/g)?.length ?? 0;
  assert.equal(lists, 5);
  assert.equal(entries, lists, 'each .ds-items list renders ds-entry + ds-sep');
  assert.equal(/<button v-for=[^>]*class="ds-item/.test(src), false, 'no bare item buttons left in a list');
});

test('the last entry has no pipe, names do not break, print keeps it', () => {
  assert.match(src, /\.ds-entry:last-child \.ds-sep \{ display: none; \}/);
  assert.match(src, /\.ds-entry \{[^}]*white-space: nowrap/);
  assert.match(src, /@media print \{ \.ds-sep/);
});
