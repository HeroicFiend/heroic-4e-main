/**
 * (KEHaSnwt): "Wishlist and Pinning are confusingly similar." Both were a star; the wishlist button was only on
 * the full item page; a player had nowhere to see their own wishlist. The wishlist now has the Lucide gift everywhere it
 * appears, a button on the compendium's item rows, the quick view and the builder's item browser rows, and a Wishlist
 * drawer in the compendium with sort, category filter and search (one shared list: composables/useWishlist).
 *
 * Run: node --import tsx --test tests/unit/wishlist-distinct-from-pins-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { sortWishlist, filterWishlist, canWishlist } from '../../packages/client/src/composables/useWishlist.ts';

const src = (rel: string) => fs.readFileSync(new URL(`../../packages/client/src/${rel}`, import.meta.url), 'utf8');

const items = [
  { id: 'a', name: 'Bag of Holding', category: 'item', level: 5, goldCost: 1000, addedAt: { toMillis: () => 3 } },
  { id: 'b', name: 'Longsword', category: 'weapon', level: null, goldCost: 15, addedAt: { toMillis: () => 1 } },
  { id: 'c', name: 'Amulet of Protection +1', category: 'item', level: 1, goldCost: null, addedAt: { toMillis: () => 2 } },
];

test('sort: newest first, name, level (none last), price (none last)', () => {
  assert.deepEqual(sortWishlist(items, 'added').map(i => i.id), ['a', 'c', 'b']);
  assert.deepEqual(sortWishlist(items, 'name').map(i => i.id), ['c', 'a', 'b']);
  assert.deepEqual(sortWishlist(items, 'level').map(i => i.id), ['c', 'a', 'b']);
  assert.deepEqual(sortWishlist(items, 'price').map(i => i.id), ['b', 'a', 'c']);
  assert.deepEqual(items.map(i => i.id), ['a', 'b', 'c'], 'sorting copies');
});

test('filter: category and name search', () => {
  assert.deepEqual(filterWishlist(items, 'item', '').map(i => i.id), ['a', 'c']);
  assert.deepEqual(filterWishlist(items, '', 'sword').map(i => i.id), ['b']);
  assert.deepEqual(filterWishlist(items, 'weapon', 'bag').map(i => i.id), []);
});

test('only things a character can own take a wishlist', () => {
  for (const c of ['weapon', 'armor', 'gear', 'item', 'magic-item', 'superior-implement']) assert.ok(canWishlist(c), c);
  for (const c of ['power', 'feat', 'monster', '', null]) assert.equal(canWishlist(c), false, String(c));
});

test('the gift glyph, never the pin star, wherever the wishlist appears', () => {
  const files = ['components/EntryCard.vue', 'pages/EntryDetailPage.vue', 'components/common/EntryDetailModal.vue',
    'components/builder/equipment/ItemPickerDrawer.vue', 'components/compendium/WishlistDrawer.vue',
    'components/campaign/PartyWishlistCard.vue', 'pages/CompendiumPage.vue'];
  for (const f of files) assert.match(src(f), /<UiGlyph name="gift" \/>/, f);
  assert.doesNotMatch(src('pages/EntryDetailPage.vue'), /On wishlist' : '☆ Wishlist'/);
  assert.doesNotMatch(src('components/campaign/PartyWishlistCard.vue'), /★ Party wishlists/);
  // the row button sits beside the pin, and every screen shares one list
  assert.match(src('components/EntryCard.vue'), /@click\.prevent\.stop="wishlist\.toggle\(entry\)"/);
  for (const f of ['components/EntryCard.vue', 'pages/EntryDetailPage.vue', 'components/common/EntryDetailModal.vue', 'components/builder/equipment/ItemPickerDrawer.vue']) {
    assert.match(src(f), /useWishlist\(\)/, f);
  }
  assert.match(src('pages/CompendiumPage.vue'), /<WishlistDrawer v-if="showWishlist"/);
});
