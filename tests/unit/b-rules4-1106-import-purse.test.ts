/**
 * 0.8.353 (B-RULES4 item 3; owed from B-RULES3 item 3): a .dnd4e import's carried coins are no longer added on top of
 * our level budget. CB's CarriedMoney is what is left after the file's gear was bought; the import now sets a starting
 * budget of 0 (custom) and takes the file's gear — base AND attached template — free, so the purse is CarriedMoney
 * exactly, and StoredMoney is still the stash (B-RULES3).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { computePurse, type CoinTxn } from '../../packages/client/src/utils/coinLedger.ts';
import { computeSpentGold } from '../../packages/client/src/composables/equipmentGold.ts';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { parseDnd4eFile, buildImportPayload } from '../../packages/client/src/utils/importDnd4e.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
const ITEMS: Record<string, Record<string, unknown>> = {
  'Longsword': { id: 'ls-1', internalId: 'ID_FMP_WEAPON_9', name: 'Longsword', goldCost: 15, category: 'weapon', itemSlot: 'one-hand' },
  'Flaming Weapon +1': { id: 'fw-1', internalId: 'ID_FMP_MAGIC_ITEM_1', name: 'Flaming Weapon +1', goldCost: 680, magicItemType: 'Weapon' },
  'Bag of Holding': { id: 'boh-1', internalId: 'ID_FMP_MAGIC_ITEM_2', name: 'Bag of Holding', goldCost: 1000, magicItemType: 'Wondrous' },
};
(globalThis as { fetch?: unknown }).fetch = async (url: string) => {
  const m = /nameExact=([^&]+)/.exec(String(url));
  const hit = m ? ITEMS[decodeURIComponent(m[1])] : undefined;
  if (hit) return { ok: true, status: 200, json: async () => ({ items: [hit] }) };
  if (String(url).includes('/api/interpreter/equipment-details')) return { ok: true, status: 200, json: async () => ({ items: [{}] }) };
  return { ok: false, status: 404, json: async () => ({}) };
};

const r = <T>(value: T) => ({ value });
const sheet = (purse: unknown) => ({
  identity: r({ name: 'Purse', level: 5, alignment: null, race: 'Human', class: 'Fighter', background: null, deity: null, paragonPath: null, epicDestiny: null, theme: '' }),
  combat: r({ hp: 50, bloodied: 25, surgeValue: 12, surges: 10, ac: 20, fort: 18, ref: 15, will: 14, initiative: 2, speed: 5 }),
  abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }), equipment: r([]),
  racialTraits: r({ items: [] }), classFeatures: r({ items: [] }), paragonPath: r(null), epicDestiny: r(null),
  proficiencies: r({ armor: '', weapons: '', implements: '' }), passivePerception: r(14), passiveInsight: r(14), rituals: r([]),
  purse: r(purse),
}) as never;
const txn = (delta: CoinTxn['delta'], stash = false): CoinTxn => ({ ts: 1, delta, ...(stash ? { stash: true as const } : {}) });

test('carried coins are the purse, not budget + carried; the file\'s gear (base and template) is taken free', async () => {
  // The exported character carries 37 gp 4 sp and stashes 200 gp.
  const before = computePurse({ startingGold: 0, spentGold: 0, entries: [txn({ gp: 237, sp: 4, cp: 0 }), txn({ gp: 200, sp: 0, cp: 0 }, true)] });
  const parsed = parseDnd4eFile(exportDnd4eXml(sheet(before)));
  assert.deepEqual(parsed.carriedMoney, { gp: 37, sp: 4, cp: 0 });
  // A sword with a template and a bag, as CB writes composite loot.
  (parsed as { loot?: unknown }).loot = [
    { equipCount: 1, elements: [{ type: 'Weapon', name: 'Longsword', internalId: 'ID_FMP_WEAPON_9' }, { type: 'Magic Item', name: 'Flaming Weapon +1', internalId: 'ID_FMP_MAGIC_ITEM_1' }] },
    { equipCount: 0, elements: [{ type: 'Magic Item', name: 'Bag of Holding', internalId: 'ID_FMP_MAGIC_ITEM_2' }] },
  ];
  const { payload, report } = await buildImportPayload(parsed);
  assert.equal(payload.startingGold, 0, 'a custom 0 gp starting budget');
  const gear = payload.selectedEquipment as Array<Record<string, any>>;
  const sword = gear.find(g => g.name === 'Longsword')!;
  assert.equal(sword.acquiredFree, true);
  assert.equal(sword.enchantment?.name, 'Flaming Weapon +1');
  assert.equal(sword.enchantment?.acquiredFree, true, 'the template rides free too (it charged 680 gp before)');
  assert.equal(computeSpentGold(gear as never), 0);

  const purse = computePurse({ startingGold: payload.startingGold as number, spentGold: computeSpentGold(gear as never), entries: payload.coinLedger as CoinTxn[] });
  assert.equal(purse.gp, 37);
  assert.equal(purse.sp, 4);
  assert.equal(purse.stash.gp, 200, 'StoredMoney is still the stash');
  assert.ok(report.warnings.some(w => /starting budget is set to 0 gp with the file's gear taken free/.test(w)), report.warnings.join(' | '));

  // Buying something afterwards spends from what the file carried.
  const later = computePurse({ startingGold: 0, spentGold: computeSpentGold([...gear, { goldCost: 30 }] as never), entries: payload.coinLedger as CoinTxn[] });
  assert.equal(later.gp, 7);
});
