/**
 * 0.8.366 lane T — treasure for a campaign.
 *  - rYdFbMDC: "Generate Parcels" filled every item parcel from ONE player's wishlist. The reporter's party (read
 *    from production): four players with a wishlist each, one item of each level 2-5 on every list, Amulet of Life +1
 *    on three. The old fill (every wish sorted by level, first fit per parcel) gave all four parcels to the first
 *    member, every press. drawWishes: a different member's list each parcel, the level fitting, chance among equals.
 *  - ujjgJfqs: the DMG's printed parcels (pp. 126-129) with their gem/art/potion forms and varied coin;
 *    the Rules Compendium's Treasure by Party Level table (the Essentials method), parsed from the compendium entry.
 *  - AsHNh5sL: the loot pool's sale price and split.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { drawWishes, itemParcelOffsets, copyParcels, type WishCandidate } from '../../packages/client/src/utils/treasureParcels.ts';
import { printedParcels, printedTotalGp, giveParcels, rerollParcel, parseAlternative, partsValue } from '../../packages/client/src/utils/parcelCoin.ts';
import { DMG_TREASURE_PARCELS } from '../../packages/client/src/data/dmgTreasureParcels.ts';
import { parseTreasureTable, rollTreasure } from '../../packages/client/src/utils/randomTreasure.ts';
import { saleValue, planSale, claimable, type LootRow } from '../../packages/client/src/utils/lootPool.ts';

/** mulberry32: a small seeded generator, so each press in the test is a different, repeatable draw. */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// The reported campaign's shape (production, read-only): member order as the wishlists come back, items by level.
const W = (uid: string, entryId: string, name: string, level: number): WishCandidate =>
  ({ uid, username: uid, entryId, name, level, goldCost: [0, 0, 520, 680, 840, 1000][level] });
const PARTY: WishCandidate[] = [
  W('devon', 'neck', 'Necklace of Keys +1', 3), W('devon', 'cloak', 'Lesser Cloaked Weapon +1', 2),
  W('devon', 'gaunt', 'Twice-Clawed Gauntlets', 4), W('devon', 'gloam', 'Gloaming Armor +1', 5),
  W('casey', 'pin', 'Pinning Weapon +1', 2), W('casey', 'war', 'Warsoul Weapon +1', 3),
  W('casey', 'life', 'Lifefont Armor +1', 4), W('casey', 'amulet', 'Amulet of Life +1', 5),
  W('blake', 'boots', 'Acrobat Boots', 2), W('blake', 'robe', 'Robe of Contingency +1', 4),
  W('blake', 'amulet', 'Amulet of Life +1', 5), W('blake', 'orb', 'Orb of Forceful Magic +1', 3),
  W('avery', 'boots', 'Acrobat Boots', 2), W('avery', 'rod', 'Rod of Corruption +1', 3),
  W('avery', 'amulet', 'Amulet of Life +1', 5), W('avery', 'dark', 'Armor of Dark Majesty +1', 4),
];
const LEVELS = [5, 4, 3, 2]; // party level 1, five characters

/** The fill the planner used before 0.8.366 (TreasureParcels.vue, 0.8.051 to 0.8.365), kept here to show the bug. */
function oldFill(levels: number[], wishes: WishCandidate[]) {
  const sorted = [...wishes].sort((a, b) => (b.level ?? 0) - (a.level ?? 0));
  const used = new Set<string>();
  return levels.map(pl => {
    const pick = sorted.find(w => !used.has(w.entryId) && w.level != null && w.level <= pl) ?? null;
    if (pick) used.add(pick.entryId);
    return pick;
  });
}

test('the bug, on the reported party: every item parcel from one player\'s list, every press', () => {
  const picks = oldFill(LEVELS, PARTY);
  assert.deepEqual(picks.map(p => p?.username), ['devon', 'devon', 'devon', 'devon']);
});

test('the fix: four parcels, four different players, each at its own level; presses differ', () => {
  // Four lists, four parcels: everyone with a list gets one this level (the fifth player has no list).
  const topWho = new Set<string>();
  const firsts = new Set<string>();
  for (let seed = 1; seed <= 60; seed++) {
    const picks = drawWishes(LEVELS, PARTY, seeded(seed));
    const who = picks.map(p => p!.username);
    assert.equal(new Set(who).size, 4, `seed ${seed}: ${who.join(', ')}`);
    picks.forEach((p, i) => assert.equal(p!.level, LEVELS[i], 'the wish fits the parcel\'s own level'));
    assert.equal(new Set(picks.map(p => p!.entryId)).size, 4, 'an item is placed once');
    topWho.add(who[0]);
    firsts.add(`${who[0]}:${picks[0]!.entryId}`);
  }
  assert.equal(topWho.size, 4, 'who gets the level 5 parcel is chance, not member order');
  assert.ok(firsts.size >= 4, 'the level 5 parcel varies between presses');
});

test('a shared wish names everyone who wanted it; a reroll keeps the others\' players and avoids the current pick', () => {
  const rng = seeded(3);
  const picks = drawWishes([5], PARTY.filter(w => w.entryId === 'amulet'), rng);
  assert.equal(picks[0]!.alsoFor?.length, 2);
  const served = new Map([['casey', 1], ['blake', 1], ['avery', 1]]);
  const [again] = drawWishes([5], PARTY, seeded(9), { served, taken: ['amulet'], avoid: ['gloam'] });
  assert.equal(again!.username, 'devon', 'the one player not yet served');
  assert.equal(again!.level, 4, 'her best wish that is not the one being replaced');
  assert.deepEqual(drawWishes([1], PARTY), [null], 'nothing at or under the level: no suggestion');
  // Five lists for four parcels: whose list sits out is chance.
  const five = [...PARTY, W('emery', 'shield', 'Shield of Defiance', 5), W('emery', 'helm', 'Helm', 4), W('emery', 'belt', 'Belt', 3), W('emery', 'ring', 'Ring', 2)];
  const out = new Set<string>();
  for (let seed = 1; seed <= 80; seed++) {
    const who = drawWishes(LEVELS, five, seeded(seed)).map(p => p!.username);
    assert.equal(new Set(who).size, 4);
    out.add(['devon', 'casey', 'blake', 'avery', 'emery'].find(u => !who.includes(u))!);
  }
  assert.equal(out.size, 5, 'any of the five can be the one who waits for the next level');
  const copy = copyParcels([{ id: 'i', label: 'x', distributed: false, kind: 'item', level: 5, partyLevel: 1, suggestion: picks[0] }]);
  assert.equal(copy[0].suggestion!.alsoFor!.length, 2, 'the planner\'s copies keep the new fields');
  assert.equal(copy[0].partyLevel, 1);
});

test('item parcels by party size (DMG p.125)', () => {
  assert.deepEqual(itemParcelOffsets(5), { offsets: [4, 3, 2, 1], dropParcel5: false });
  assert.deepEqual(itemParcelOffsets(4).offsets, [4, 3, 1]);
  assert.deepEqual(itemParcelOffsets(6).offsets, [4, 3, 2, 2, 1]);
  assert.deepEqual(itemParcelOffsets(1), { offsets: [2], dropParcel5: true });
  assert.equal(itemParcelOffsets(8).offsets.length, 7);
});

test('the printed parcels add up to the printed totals; only the book\'s own print errors are left out', () => {
  const errors: string[] = [];
  for (let l = 1; l <= 30; l++) {
    const parcels = printedParcels(l);
    assert.equal(parcels.length, 6);
    assert.equal(Math.round(parcels.reduce((s, p) => s + p.value, 0)), printedTotalGp(l), `level ${l}`);
    DMG_TREASURE_PARCELS[l].parcels.forEach((alts, i) => alts.forEach(a => {
      const parts = parseAlternative(a);
      assert.ok(parts, `level ${l}: "${a}" reads`);
      if (partsValue(parts!) !== parcels[i].value) errors.push(`${l}/${i + 5}`);
    }));
  }
  assert.deepEqual(errors, ['23/6', '26/6', '27/8', '29/5'], 'the alternatives the DMG misprinted');
  assert.deepEqual(printedParcels(1).map(p => p.value), [200, 180, 120, 120, 60, 40], 'level 1 as printed (was 216/180/108/108/72/36)');
});

test('vary the coin: printed forms, uneven coin, the level\'s total kept', () => {
  let roundEverywhere = 0;
  let gemsOrArtOrPotions = 0;
  for (let seed = 1; seed <= 40; seed++) {
    for (const l of [1, 3, 9, 17, 24]) {
      const given = giveParcels(l, { vary: true, rng: seeded(seed * 31 + l) });
      assert.equal(Math.round(given.reduce((s, g) => s + g.value, 0) * 100) / 100, printedTotalGp(l), `level ${l} seed ${seed}`);
      const coins = given.flatMap(g => g.parts.filter(p => p.kind === 'coin').map(p => p.n));
      if (coins.every(n => n % 10 === 0)) roundEverywhere++;
      if (given.some(g => g.parts.some(p => p.kind !== 'coin'))) gemsOrArtOrPotions++;
    }
  }
  assert.ok(roundEverywhere < 10, `round amounts are now the exception (${roundEverywhere} of 200)`);
  assert.ok(gemsOrArtOrPotions > 150, 'gems, art objects and potions turn up');
  assert.deepEqual(giveParcels(1).map(g => g.value), [200, 180, 120, 120, 60, 40], 'plain: the printed coin');
  assert.equal(giveParcels(1, { dropParcel5: true }).length, 5);
  const r = rerollParcel(6, 5, 1037, seeded(4))!;
  assert.equal(r.value, 1037, 'a re-rolled parcel keeps its varied worth');
});

// Excerpt of the compendium's "Treasure by Party Level" (RC p.298) entry, as the API serves it.
const RC = '<table><tr><td>1<td>(11–14) 2d6 × 100 sp; (15+) 2d6 × 10 gp; (18+) 1d2 gems worth 100 gp; (20+) one art object worth 250 gp; (13+) one magic item of level 1d4 + 1</td>'
  + '<tr><td>6<td>(11+) 8d8 × 10 gp; (14–19) 1d4 gems worth 100 gp; (20+) one gem worth 500 gp; (18+) 1d3 art objects worth 250 gp; (13+) one magic item of level 1d4 + 6'
  + '<tr><td>14<td>(11–19) 1d8 × 1,000 gp; (20+) 1d6 × 10 pp; (13–18) 1d4 gems worth 1,000 gp; (19+) one gem worth 5,000 gp; (17–19) 1d2 art objects worth 2,500 gp; (20+) one art object worth 7,500 gp; (13+) one magic item of level 1d4 + 14'
  + '<tr><td>21<td>(11–20) 1d8 × 100 pp; (13+) 2d6 gems worth 5,000 gp; (16–18) 1d3 art objects worth 15,000 gp; (19+) one object worth 50,000 gp; (13+) one magic item of level 1d4 + 21'
  + '<tr><td>28<td>(11–17) 1d8 × 1,000 pp; (18+) 2d8 × 5 ad; (13+) 3d6 art objects worth 50,000 gp; (13+) one magic item of level 1d2 + 28;'
  + '<tr><td>30<td>(11–16) 1d12 × 1,000 pp; (17+) 2d12 × 5 ad; (13+) 4d6 art objects worth 50,000 gp; (13–18) one magic item of level 30; (19+) two items of level 30</table>';

test('random treasure: the Rules Compendium table reads line by line, and a roll stays inside it', () => {
  const { table, unread } = parseTreasureTable(RC);
  assert.deepEqual(unread, []);
  assert.deepEqual(table[1].coins!.map(b => [b.lo, b.hi, b.unit]), [[11, 14, 'sp'], [15, 20, 'gp']]);
  assert.deepEqual(table[6].gems!.map(b => [b.lo, b.hi, b.each]), [[14, 19, 100], [20, 20, 500]]);
  assert.equal(table[21].art![1].each, 50000);
  assert.equal(table[30].item![1].items, 2);
  let empty = 0;
  let maxL1 = 0;
  for (let seed = 1; seed <= 400; seed++) {
    const t = rollTreasure(table, 1, seeded(seed));
    assert.deepEqual(t.map(r => r.line), ['coins', 'gems', 'art', 'item']);
    if (t.every(r => !r.text)) empty++;
    maxL1 = Math.max(maxL1, t.reduce((s, r) => s + (r.value ?? 0), 0));
    const item = t.find(r => r.line === 'item')!;
    if (item.itemLevels) assert.ok(item.itemLevels[0] >= 2 && item.itemLevels[0] <= 5);
  }
  assert.ok(empty > 20, 'a treasure can hold nothing (every line needs 11+)');
  assert.ok(maxL1 <= 570, 'level 1 holds at most 570 gp in coin and valuables, as the reporter says');
});

test('loot pool: magic items sell at one fifth (or by rarity), money at full value; the split is in whole gp', () => {
  const row = (over: Partial<LootRow>): LootRow => ({ id: Math.random().toString(36), kind: 'item', name: 'x', value: 1000, status: 'pool', ...over });
  assert.equal(saleValue(row({})), 200);
  assert.equal(saleValue(row({ rarity: 'Uncommon' }), 'rarity'), 500);
  assert.equal(saleValue(row({ rarity: 'Rare' }), 'rarity'), 1000);
  assert.equal(saleValue(row({ kind: 'money', value: 280 })), 280);
  const rows = [row({ value: 1000 }), row({ value: 840 }), row({ kind: 'money', value: 280 }), row({ status: 'claimed', value: 5000 })];
  const chars = ['A', 'B', 'C', 'D', 'E'].map(n => ({ charId: n, name: n }));
  const plan = planSale(rows, chars);
  assert.equal(plan.total, 200 + 168 + 280);
  assert.equal(plan.each, 129);
  assert.equal(plan.left, 3, 'what does not split evenly stays in the pool');
  assert.equal(plan.sold.length, 3, 'a claimed item is not sold');
  assert.ok(claimable(row({ entryId: 'e' }), false));
  assert.ok(!claimable(row({ entryId: 'e' }), true), 'the DM switched claiming off');
  // 0.8.367 (lane L): a member claims money too (onto their own character's coin purse).
  assert.ok(claimable(row({ kind: 'money' }), false));
  assert.ok(!claimable(row({ kind: 'money' }), true));
});

test('the rules file holds the loot pool block (scripts/check-loot-rules.mjs runs it on the emulator)', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const start = rules.indexOf('match /loot/{lootId}');
  assert.ok(start > 0);
  const block = rules.slice(start, start + 4000);
  assert.match(block, /claimsOn\(\)/);
  assert.match(block, /resource\.data\.status == 'pool'/);
  assert.match(block, /get\('characterIds', \[\]\)/);
});
