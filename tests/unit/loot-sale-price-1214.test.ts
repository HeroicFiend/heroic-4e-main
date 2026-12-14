/**
 * 0.8.369 (op10g34g — a user asked that the loot pool sell different rarities for different shares of the price by
 * default, and that the GM can change an item's sale price by hand before the sale): utils/lootPool.ts.
 *  1. One table (SALE_SHARE) read by one function (salePriceFor): RC p.277 by rarity (common 20 %, uncommon 50 %,
 *     rare 100 %); no rarity, or the owner's "one fifth" choice: one fifth; gems, art, goods and coin at full worth.
 *  2. A campaign with no sale rule saved sells by rarity; the owner's "one fifth" still holds.
 *  3. The DM's own price: a plain number of gp, 0 or more, to the copper ("250", "12.5", "1,300"); anything else is
 *     refused. The sale uses it and keeps the default beside it. Coin takes no price of its own.
 *  4. The sale changes a row's status, price and time only: a note someone wrote on the row stays as written.
 *  5. The Firestore rules do not pin `soldFor` to a formula: no rule change.
 * Invented items only.
 *
 * Run: node --import tsx --test tests/unit/loot-sale-price-1214.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  SALE_SHARE, salePriceFor, saleValue, saleShareFor, lootSaleRuleOf, parseSalePrice, canSetSalePrice, planSale,
  MAX_SALE_PRICE, type LootRow,
} from '../../packages/client/src/utils/lootPool.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
let n = 0;
const row = (over: Partial<LootRow>): LootRow => ({ id: `r${++n}`, kind: 'item', name: 'Lantern of the Mire', value: 1000, status: 'pool', ...over });

test('the default sale price comes from one table: by rarity (RC p.277), one fifth otherwise, money at its worth', () => {
  assert.deepEqual(SALE_SHARE.byRarity, { common: 0.2, uncommon: 0.5, rare: 1 });
  assert.equal(salePriceFor(row({ rarity: 'Common' }), 'rarity'), 200);
  assert.equal(salePriceFor(row({ rarity: 'Uncommon' }), 'rarity'), 500);
  assert.equal(salePriceFor(row({ rarity: ' rare ' }), 'rarity'), 1000);
  assert.equal(salePriceFor(row({ rarity: null }), 'rarity'), 200, 'no rarity: the original one fifth');
  assert.equal(salePriceFor(row({ rarity: 'Mythic' }), 'rarity'), 200, 'a rarity the table does not know: one fifth');
  assert.equal(salePriceFor(row({ rarity: 'Rare' }), 'fifth'), 200, 'the owner chose one fifth for every item');
  assert.equal(salePriceFor(row({ value: 73, rarity: 'Common' }), 'rarity'), 14.6);
  assert.equal(salePriceFor(row({ value: 0.07, rarity: 'Common' }), 'rarity'), 0.01, 'rounded down to the copper');
  assert.equal(salePriceFor(row({ kind: 'money', value: 100, count: 3, unit: 'gem' }), 'rarity'), 300, 'gems at full worth');
  assert.equal(salePriceFor(row({ kind: 'money', value: 0.1, count: 25, unit: 'sp' }), 'rarity'), 2.5, 'coin at face value');
  assert.equal(salePriceFor(row({ kind: 'money', name: 'silver idol', value: 45 }), 'rarity'), 45, 'goods by hand at their stated value');
  assert.equal(saleValue, salePriceFor, 'the older name reads the same function');
  assert.equal(saleShareFor({ kind: 'money', rarity: 'Rare' }, 'rarity'), 1);
});

test('a campaign with no sale rule saved sells by rarity; the owner\'s one fifth still holds', () => {
  assert.equal(lootSaleRuleOf(undefined), 'rarity');
  assert.equal(lootSaleRuleOf({}), 'rarity');
  assert.equal(lootSaleRuleOf({ lootSaleRule: 'rarity' }), 'rarity');
  assert.equal(lootSaleRuleOf({ lootSaleRule: 'fifth' }), 'fifth');
  assert.equal(lootSaleRuleOf({ lootSaleRule: 'half' }), 'rarity');
});

test('a price the DM types: gp, 0 or more, to the copper; anything else refused', () => {
  assert.equal(parseSalePrice('250'), 250);
  assert.equal(parseSalePrice(' 12.345 '), 12.35);
  assert.equal(parseSalePrice('0'), 0, 'giving it away for nothing is a price');
  assert.equal(parseSalePrice(40), 40);
  assert.equal(parseSalePrice('.5'), 0.5);
  assert.equal(parseSalePrice('12.'), 12);
  for (const bad of ['-5', 'abc', '12gp', 'NaN', 'Infinity', '1e12', '', '   ', null, undefined, {}, -1]) {
    assert.equal(parseSalePrice(bad), null, String(bad));
  }
  assert.equal(parseSalePrice(String(MAX_SALE_PRICE)), MAX_SALE_PRICE);
  assert.equal(parseSalePrice(String(MAX_SALE_PRICE + 1)), null);
});

test('a price is typed the way the pool prints gp: thousands may be grouped; other spellings of a number are refused', () => {
  assert.equal(parseSalePrice('1,300'), 1300);
  assert.equal(parseSalePrice('3,125,000'), 3125000);
  assert.equal(parseSalePrice('1,300.5'), 1300.5);
  // A typing slip is not a price: nothing a person would not write on paper is read as a number.
  for (const bad of ['1e3', '0x10', '0b11', '+5', '1,30', '12,5', ',300', '1,3000', '1 300', '1.2.3', '.', '1_000', '５']) {
    assert.equal(parseSalePrice(bad), null, bad);
  }
});

test('coin takes no price of its own; items, gems, art and goods by hand do', () => {
  assert.ok(canSetSalePrice({ kind: 'item', unit: null }));
  assert.ok(canSetSalePrice({ kind: 'money', unit: 'gem' }));
  assert.ok(canSetSalePrice({ kind: 'money', unit: 'art' }));
  assert.ok(canSetSalePrice({ kind: 'money', unit: null }), 'goods by hand');
  for (const unit of ['cp', 'sp', 'gp', 'pp', 'ad'] as const) assert.ok(!canSetSalePrice({ kind: 'money', unit }), unit);
  // A price typed against a coin row (however it got there) is not used by the sale.
  const coin = row({ kind: 'money', name: 'gp', unit: 'gp', value: 1, count: 30 });
  const gems = row({ kind: 'money', name: 'gem', unit: 'gem', value: 100, count: 2 });
  const plan = planSale([coin, gems], [{ charId: 'A', name: 'A' }], 'rarity', { [coin.id]: '500', [gems.id]: '150' });
  const byId = Object.fromEntries(plan.sold.map(s => [s.id, s]));
  assert.deepEqual([byId[coin.id].brought, byId[coin.id].default], [30, 30]);
  assert.deepEqual([byId[gems.id].brought, byId[gems.id].default], [150, 200]);
});

test('the sale uses the DM\'s price, keeps the default beside it, and splits the total', () => {
  const a = row({ rarity: 'Uncommon', value: 1000 });
  const b = row({ rarity: 'Common', value: 1000 });
  const c = row({ kind: 'money', name: 'gp', unit: 'gp', value: 1, count: 30 });
  const chars = ['A', 'B', 'C'].map(x => ({ charId: x, name: x }));
  const plan = planSale([a, b, c], chars, 'rarity', { [a.id]: '650', [b.id]: '', [c.id]: '-3' });
  const byId = Object.fromEntries(plan.sold.map(s => [s.id, s]));
  assert.deepEqual([byId[a.id].brought, byId[a.id].default], [650, 500], 'the DM\'s price, and the default kept');
  assert.deepEqual([byId[b.id].brought, byId[b.id].default], [200, 200], 'empty: the default');
  assert.deepEqual([byId[c.id].brought, byId[c.id].default], [30, 30], 'a refused price is not used');
  assert.equal(plan.total, 880);
  assert.equal(plan.each, 293);
  assert.equal(plan.left, 1);
  const noPrices = planSale([a, b, c], chars, 'rarity');
  assert.equal(noPrices.total, 730);
});

test('the sale changes a row\'s status, price and time only: a note someone wrote on the row stays as written', () => {
  const src = read('packages/client/src/firebaseLoot.ts');
  const start = src.indexOf('export async function sellAndSplit');
  const body = src.slice(start, src.indexOf('await batch.commit();', start));
  assert.ok(start > 0 && body.length > 0);
  assert.match(body, /batch\.update\(doc\(lootCol\(campaignId\), s\.id\), \{ status: 'sold', soldFor: s\.brought, soldAt: serverTimestamp\(\) \}\);/);
  const soldWrite = body.slice(body.indexOf('for (const s of plan.sold)'), body.indexOf('const written'));
  assert.ok(!/note/.test(soldWrite.replace(/\/\/[^\n]*/g, '')), 'the sold row\'s note is not written');
});

test('the rules let the DM team write soldFor and note with no formula: no rule change is needed', () => {
  const rules = read('firestore.rules');
  const start = rules.indexOf('match /loot/{lootId}');
  const block = rules.slice(start, start + 6000);
  assert.ok(start > 0);
  assert.match(block, /isDMorCoDM\(\)\s*&& lootShape\(request\.resource\.data\)\s*&& request\.resource\.data\.diff\(resource\.data\)\.affectedKeys\(\)\.hasOnly\(\s*\['status', 'claimedBy', 'claimedCharId', 'claimedCharName', 'landed', 'soldFor', 'soldAt', 'note',/);
  assert.ok(!/soldFor\s*==/.test(block), 'soldFor is not pinned to a formula');
});

test('players see no price field: the price editor is the DM team\'s only', () => {
  const card = read('packages/client/src/components/campaign/LootPoolCard.vue');
  assert.match(card, /<span v-if="canDm && canSetSalePrice\(r\)" class="loot-price" data-testid="loot-price">/);
  assert.ok(!/v-html/.test(card));
});
