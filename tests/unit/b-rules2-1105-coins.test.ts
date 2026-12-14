/**
 * 0.8.351 (B-RULES2, decision 12 — RAW): coins.
 *   - Every coin weighs the same, fifty to the pound; astral diamonds 500 to the pound (prod glossary "Coins and Other
 *     Currency", RC). 0.8.349's "gold weighed as platinum" reading is reverted.
 *   - A STASH line on the coin ledger: coins owned but not carried. A stash entry moves coins between the purse and the
 *     stash (wealth unchanged), and only carried coins weigh. The .dnd4e export writes it as CB's StoredMoney.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computePurse, normalizeLedger, formatCoins, type CoinTxn } from '../../packages/client/src/utils/coinLedger.ts';
import { purseWeight, coinWeight } from '../../packages/client/src/utils/inventory.ts';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';

const txn = (delta: CoinTxn['delta'], stash = false): CoinTxn => ({ ts: 1, delta, ...(stash ? { stash: true as const } : {}) });

test('RAW weight: gold weighs as gold (no platinum reading); diamonds 500 to the pound', () => {
  assert.equal(purseWeight({ gp: 32000, sp: 0, cp: 0 }), 640, '32,000 gold coins = 640 lb, as the book says');
  assert.equal(purseWeight({ gp: 100, pp: 10, ad: 50 }), (100 + 10) / 50 + 50 / 500);
  assert.equal(coinWeight({ sp: 50 }), 1);
});

test('the stash: coins put away leave the purse, keep the wealth, and weigh nothing', () => {
  // An 11th-level budget of 32,000 gp: stash 30,000 gp of it.
  const p = computePurse({ startingGold: 32000, spentGold: 0, entries: [txn({ gp: 30000, sp: 0, cp: 0 }, true)] });
  assert.equal(p.gp, 2000, 'carried');
  assert.equal(p.totalGp, 2000);
  assert.deepEqual(p.stash, { gp: 30000, sp: 0, cp: 0 });
  assert.equal(p.stashGp, 30000);
  assert.deepEqual(p.ledger, { gp: 0, sp: 0, cp: 0 }, 'a stash move is not a gain or a spend');
  assert.equal(purseWeight(p), 40, 'only the 2,000 carried gold coins weigh');
  // Take 500 back out.
  const q = computePurse({ startingGold: 32000, spentGold: 0, entries: [txn({ gp: 30000, sp: 0, cp: 0 }, true), txn({ gp: -500, sp: 0, cp: 0 }, true)] });
  assert.equal(q.gp, 2500);
  assert.equal(q.stash.gp, 29500);
  assert.equal(q.totalGp + q.stashGp, 32000, 'wealth unchanged');
});

test('the stash: platinum and diamonds; stashing platinum the purse holds as gold makes change', () => {
  const p = computePurse({
    startingGold: 1000, spentGold: 0,
    entries: [txn({ gp: 0, sp: 0, cp: 0, ad: 2 }), txn({ gp: 0, sp: 0, cp: 0, ad: 2 }, true), txn({ gp: 0, sp: 0, cp: 0, pp: 5 }, true)],
  });
  assert.equal(p.ad ?? 0, 0, 'both diamonds stashed');
  assert.deepEqual(p.stash, { gp: 0, sp: 0, cp: 0, pp: 5, ad: 2 });
  assert.equal(p.gp, 500, '5 pp of stash paid out of the 1,000 gold carried');
  // Taking back more than the stash holds takes what is there, never a negative stash.
  const q = computePurse({ startingGold: 100, spentGold: 0, entries: [txn({ gp: 50, sp: 0, cp: 0 }, true), txn({ gp: -80, sp: 0, cp: 0 }, true)] });
  assert.deepEqual(q.stash, { gp: 0, sp: 0, cp: 0 });
  assert.equal(q.gp, 100);
});

test('the stash flag survives normalizeLedger (a save round trip); play entries stay unflagged', () => {
  const back = normalizeLedger([
    { ts: 5, delta: { gp: 10, sp: 0, cp: 0 }, stash: true },
    { ts: 6, delta: { gp: 3, sp: 0, cp: 0 }, note: 'loot' },
    { ts: 7, delta: { gp: 4, sp: 0, cp: 0 }, stash: 'yes' },
  ]);
  assert.equal(back[0].stash, true);
  assert.equal('stash' in back[1], false);
  assert.equal('stash' in back[2], false, 'only a literal true is a stash entry');
});

test('.dnd4e: the stash is StoredMoney, the purse is CarriedMoney; no stash keeps CB\'s empty field', () => {
  const r = <T>(value: T) => ({ value });
  const sheet = (purse: unknown) => ({
    identity: r({ name: 'Stash', level: 11, alignment: null, race: 'Human', class: 'Fighter', background: null, deity: null, paragonPath: null, epicDestiny: null, theme: '' }),
    combat: r({ hp: 80, bloodied: 40, surgeValue: 20, surges: 10, ac: 25, fort: 23, ref: 21, will: 20, initiative: 5, speed: 5 }),
    abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }), equipment: r([]),
    racialTraits: r({ items: [] }), classFeatures: r({ items: [] }), paragonPath: r(null), epicDestiny: r(null),
    proficiencies: r({ armor: '', weapons: '', implements: '' }), passivePerception: r(14), passiveInsight: r(14), rituals: r([]),
    purse: r(purse),
  }) as never;
  const p = computePurse({ startingGold: 32000, spentGold: 0, entries: [txn({ gp: 30000, sp: 0, cp: 0 }, true)] });
  const xml = exportDnd4eXml(sheet(p));
  assert.match(xml, /<CarriedMoney>\s*2,000 gp\s*<\/CarriedMoney>/);
  assert.match(xml, /<StoredMoney>\s*30,000 gp\s*<\/StoredMoney>/);
  const none = exportDnd4eXml(sheet(computePurse({ startingGold: 10, spentGold: 0 })));
  assert.doesNotMatch(none, /<StoredMoney>\s*\S+gp/);
  assert.equal(formatCoins(p.stash), '30,000 gp');
});
