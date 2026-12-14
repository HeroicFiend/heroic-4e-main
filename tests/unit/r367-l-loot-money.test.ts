/**
 * 0.8.367 lane L — the loot pool's money reaches the sheets.
 *  1. A sale's shares, a given money row, a claimed money row and the handed-out treasury are COIN AWARDS
 *     (utils/coinAwards.ts) the owner accepts into the sheet's coin ledger; accepting twice adds nothing; an accepted
 *     award another tab's save dropped comes back; a character the payer owns is paid at once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  acceptCoinsIntoPayload, coinsToReapply, coinAwardDoc, splitAwardees, gpToCoins, isCoinGift, coinsLabel, coinsWorthGp,
} from '../../packages/client/src/utils/coinAwards.ts';
import { normalizeLedger, computePurse } from '../../packages/client/src/utils/coinLedger.ts';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('a coin award lands once in the coin ledger: a second accept adds nothing', () => {
  const payload: Record<string, unknown> = { coinLedger: [{ ts: 1, delta: { gp: 10, sp: 0, cp: 0 }, note: 'tavern' }] };
  const once = acceptCoinsIntoPayload(payload, 'gift1', { gp: 129 }, 'Share of the loot pool sale (Keep)', 5);
  const ledger = once.coinLedger as Array<{ ref?: string; delta: { gp: number }; note?: string }>;
  assert.equal(ledger.length, 2);
  assert.deepEqual(ledger[1], { ts: 5, delta: { gp: 129, sp: 0, cp: 0 }, note: 'Share of the loot pool sale (Keep)', ref: 'gift1' });
  assert.deepEqual(once.giftsApplied, ['gift1']);
  const twice = acceptCoinsIntoPayload(once, 'gift1', { gp: 129 }, 'again', 9);
  assert.equal(twice, once, 'the ledger already holds the award: unchanged');
  const purse = computePurse({ startingGold: 100, spentGold: 0, entries: normalizeLedger(twice.coinLedger) });
  assert.equal(purse.totalGp, 100 + 10 + 129);
  assert.equal(normalizeLedger(twice.coinLedger)[1].ref, 'gift1', 'the ref survives a load (normalizeLedger)');
});

test('an accepted award another tab dropped comes back; one the player removed stays removed', () => {
  const accepted = {
    a: { campaignId: 'c', coins: { gp: 5, sp: 0, cp: 0 }, note: 'x', acceptedAt: 1 },
    b: { campaignId: 'c', coins: { gp: 7, sp: 0, cp: 0 }, note: 'y', acceptedAt: 2 },
  };
  assert.deepEqual(coinsToReapply(accepted, { coinLedger: [], giftsApplied: [] }).map(r => r.ref), ['a', 'b']);
  assert.deepEqual(coinsToReapply(accepted, { coinLedger: [{ ref: 'a', delta: { gp: 5 } }], giftsApplied: ['b'] }), []);
});

test('the award document: coins only, whole and non-negative; the payer\'s own characters are paid at once', () => {
  const d = coinAwardDoc({ to: { charId: 'ch1', name: 'Ari', ownerUid: 'p1' }, coins: { gp: 12.9, pp: 0 }, fromUid: 'dm', fromName: 'DM', note: 'n' });
  assert.deepEqual(d, { kind: 'coins', coins: { gp: 12, sp: 0, cp: 0 }, itemName: '12 gp', toUid: 'p1', toCharId: 'ch1', toCharName: 'Ari', fromUid: 'dm', fromName: 'DM', note: 'n' });
  assert.ok(isCoinGift(d) && !isCoinGift({ itemRef: {} }));
  assert.deepEqual(gpToCoins(12.57), { gp: 12, sp: 5, cp: 7 });
  assert.equal(coinsLabel({ pp: 2, gp: 30 }), '2 pp 30 gp');
  assert.equal(coinsWorthGp({ pp: 2, gp: 30, sp: 5 }), 230.5);
  const chars = [{ charId: 'a', name: 'A', ownerUid: 'dm' }, { charId: 'b', name: 'B', ownerUid: 'p1' }];
  const s = splitAwardees(chars, 'dm');
  assert.deepEqual([s.direct.map(c => c.charId), s.offers.map(c => c.charId)], [['a'], ['b']]);
});

test('the sale writes coin awards, not the campaign treasury; the treasury is handed out the same way', () => {
  const loot = read('packages/client/src/firebaseLoot.ts');
  const sale = loot.slice(loot.indexOf('export async function sellAndSplit'), loot.indexOf('export async function giveMoneyRow'));
  assert.ok(sale.length > 200);
  assert.doesNotMatch(sale, /characterState/, 'a sale no longer raises the treasury');
  assert.match(sale, /awardsInto\(/);
  const hand = loot.slice(loot.indexOf('export async function handOutTreasury'));
  assert.match(hand, /gold: 0/);
  assert.match(hand, /awardsInto\(/);
});

test('firestore.rules: a coin award is a gift of kind coins with whole coins and no item; members claim money rows', () => {
  const rules = read('firestore.rules');
  const g = rules.slice(rules.indexOf('match /gifts/{giftId}'), rules.indexOf('match /loot/{lootId}'));
  assert.match(g, /'kind', 'coins'\]/);
  assert.match(g, /function validCoins\(c\)/);
  assert.match(g, /c\.get\(k, 0\) is int && c\.get\(k, 0\) >= 0/);
  assert.match(g, /giftBody\(request\.resource\.data\)/);
  const l = rules.slice(rules.indexOf('match /loot/{lootId}'), rules.indexOf('match /loot/{lootId}') + 14000);
  assert.match(l, /resource\.data\.kind in \['item', 'money'\]/);
});

// ── 2. Money quantities: an amount and a count, splittable, part-claims leave the rest ──────────────────────────────
import { lootLabel, rowWorth, moneyRowCoins, planShare, saleValue, pieces } from '../../packages/client/src/utils/lootPool.ts';
import { poolRowsFor } from '../../packages/client/src/utils/parcelLoot.ts';

test('a money row carries a count and what one piece is worth; it reads, sells and pays by the piece', () => {
  const gems = { kind: 'money' as const, name: 'gem', value: 100, count: 3, unit: 'gem' as const };
  assert.equal(lootLabel(gems), 'three gems worth 100 gp each');
  assert.equal(lootLabel(gems, 1), 'one gem worth 100 gp');
  assert.equal(rowWorth(gems), 300);
  assert.equal(saleValue(gems), 300);
  assert.deepEqual(moneyRowCoins(gems, 2), { gp: 200, sp: 0, cp: 0 });
  const sp = { kind: 'money' as const, name: 'sp', value: 0.1, count: 300, unit: 'sp' as const };
  assert.equal(lootLabel(sp), '300 sp');
  assert.equal(rowWorth(sp), 30);
  assert.deepEqual(moneyRowCoins(sp, 120), { gp: 0, sp: 120, cp: 0 }, 'coins pay in their own coin');
  assert.deepEqual(moneyRowCoins({ value: 100, count: 7, unit: 'pp' }, 7), { gp: 0, sp: 0, cp: 0, pp: 7 });
  assert.equal(lootLabel({ kind: 'money', name: 'silver idol', value: 50, count: 2 }), '2 × silver idol, 50 gp each');
  assert.equal(pieces({ count: null }), 1, 'a 0.8.366 row (no count) is one piece of its whole value');
  assert.equal(saleValue({ kind: 'money', value: 280 }), 280);
  assert.deepEqual(planShare({ count: 7 }, 3), { each: 2, left: 1 });
  assert.equal(planShare({ count: 2 }, 3), null, 'fewer pieces than characters: give it to one, or sell it');
});

test('a parcel\'s printed form goes into the pool as counted rows (the planner and the Loot Roller share it)', async () => {
  const rows = await poolRowsFor('two 100 gp gems + 300 sp + one potion of healing', 280, async () => null);
  assert.deepEqual(rows, [
    { kind: 'money', name: 'gem', unit: 'gem', count: 2, value: 100 },
    { kind: 'money', name: 'sp', unit: 'sp', count: 300, value: 0.1 },
    { kind: 'money', name: 'potion of healing', value: 50 },
  ]);
  const rolled = await poolRowsFor('Treasure 1: three 250 gp art objects (d20 19)', 750, async () => null);
  assert.deepEqual(rolled, [{ kind: 'money', name: 'art object', unit: 'art', count: 3, value: 250 }]);
  assert.deepEqual(await poolRowsFor('a chest of odd things', 40, async () => null), [{ kind: 'money', name: 'a chest of odd things', value: 40 }]);
});

test('firestore.rules: a member\'s part-claim is two writes checked against each other', () => {
  const rules = read('firestore.rules');
  const l = rules.slice(rules.indexOf('match /loot/{lootId}'), rules.indexOf('match /loot/{lootId}') + 9000);
  assert.match(l, /function partClaimCreate\(\)/);
  assert.match(l, /after\.get\('count', 1\) == src\.get\('count', 1\) - d\.count/);
  assert.match(l, /after\.get\('lastSplit', null\) == lootId/);
  assert.match(l, /function partClaimRest\(\)/);
  assert.match(l, /!exists\(lootDoc\(d\.lastSplit\)\)/);
});

// ── 3. Homebrew items in the pool ──────────────────────────────────────────────────────────────────────────────────
import { isHomebrewLoot, claimable as claimableRow } from '../../packages/client/src/utils/lootPool.ts';

test('a homebrew pool item carries the gift payload and is claimable like a compendium item', () => {
  const brew = { id: 'h', kind: 'item' as const, name: 'Blade of Secrets', value: 1000, status: 'pool' as const, entryId: null,
    itemRef: { packId: 'pk', entryId: 'e1', rootId: 'homebrew:pk:e1' },
    itemFields: { category: 'item', magicItemType: 'Weapon', itemSlot: null, rarity: 'Rare', level: 5, goldCost: 1000, fields: {}, description: '' },
    itemSnapshot: { entries: [], packName: 'Secrets' } };
  assert.ok(isHomebrewLoot(brew));
  assert.ok(claimableRow(brew, false));
  assert.ok(!isHomebrewLoot({ itemRef: { packId: '', entryId: 'x', rootId: 'x' }, itemFields: brew.itemFields, itemSnapshot: brew.itemSnapshot }), 'a compendium payload is not homebrew');
  const card = read('packages/client/src/components/campaign/LootPoolCard.vue');
  assert.match(card, /listMyPacks\(props\.myUid\)/, 'the DM\'s own packs');
  assert.match(card, /props\.campaignPackIds/, 'the campaign\'s packs');
  assert.match(card, /revealClaimedEntry\(row\.itemRef!\.rootId\)/, 'a claimed homebrew item is revealed like an accepted gift');
  const rules = read('firestore.rules');
  assert.match(rules.slice(rules.indexOf('match /loot/{lootId}')), /d\.get\('itemSnapshot', null\) is map/);
});

// ── 4. The Encounter Builder's Loot Roller: the planner's parcels and its loot pool ─────────────────────────────────
test('the Loot Roller rolls the planner\'s parcels and sends to the same loot pool, with no gold piles of its own', () => {
  const roller = read('packages/client/src/components/prep/LootRoller.vue');
  assert.match(roller, /giveParcels\(level\.value, \{ vary: vary\.value, dropParcel5 \}\)/, 'the printed money parcels');
  assert.match(roller, /itemParcelOffsets\(size\.value\)/, 'item parcels by party size');
  assert.match(roller, /poolRowsFor\(r\.name, r\.gold \?\? 0, findPotionRow\)/, 'the planner\'s conversion into pool rows');
  assert.match(roller, /addLoot\(poolCampaign\.value, uid, rows\)/, 'the campaign\'s loot pool');
  assert.doesNotMatch(roller, /goldLeft|itemPrice\(level\.value\) \/ 3/, 'its own gold split is gone');
  const planner = read('packages/client/src/components/campaign/TreasureParcels.vue');
  assert.match(planner, /poolRowsFor\(p\.label, p\.value \?\? 0, findPotionRow\)/, 'the planner uses the same conversion');
  assert.match(read('packages/client/src/pages/EncounterBuilderPage.vue'), /<LootRoller :initial-level="partyLevel" :party-size="partySize" \/>/);
});
