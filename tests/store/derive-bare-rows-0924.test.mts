/**
 * 0.8.318 — an imported character's BARE equipment rows reach the delve seat healed, without the builder opened.
 *
 * A .dnd4e import (and any save written before the base fields existed) stores an equipped row as an id and a name:
 * no armor bonus, no armor type, no weapon group. The builder store heals such rows on load from the same
 * equipment-details the add path reads (refreshItemRawRules, matched by row id since the 0.8.318 review) — but only
 * the BUILDER did: the delve seat derives the character headless (deriveCharacterSnapshot), and that runtime left
 * the rows bare, so the seat's stamp counted no armour (Dwrf_Axe: AC 15 where the Character Builder says 23) until
 * the player opened the character in the builder and saved it. The sheet loads through the builder store itself
 * (store.load → restoreFromPayload), which already heals — tests/store/equipment-hydration-order-0924.test.mts.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';

// Copied from /api/interpreter/equipment-details (as tests/store/equipment-hydration-order-0924.test.mts).
const CHAINMAIL = {
  id: '9e47a6e0-07d2-487f-88f2-14b8d919030f', internalId: 'ID_FMP_ARMOR_4', name: 'Chainmail', category: 'armor',
  magicItemType: null, itemSlot: 'Body', level: null, weaponGroup: null, weaponProperties: null, handsRequired: null,
  weaponCategory: null, proficiencyBonus: null, armorType: 'Heavy', armorCategory: 'Chain', armorWorn: null,
  armorBonus: 6, shieldBonus: null, checkPenalty: -1, speedPenalty: -1, enhancement: null, implementGroup: null,
  implementEquiv: null, implementFor: null, goldCost: 40, property: null, alternateSlot: null,
  rawRules: [
    { tag: 'statadd', attrs: { name: 'Armor Class', type: 'Armor', value: '6' } },
    { tag: 'statadd', attrs: { name: 'Armor Penalty', type: 'Chain', value: '-1' } },
    { tag: 'statadd', attrs: { name: 'Speed', type: 'Armor', value: '-1' } },
    { tag: 'statadd', attrs: { name: 'attack rolls', value: '-2', requires: '!Armor Proficiency (Chainmail)' } },
    { tag: 'statadd', attrs: { name: 'Reflex Defense', value: '-2', requires: '!Armor Proficiency (Chainmail)' } },
    { tag: 'statadd', attrs: { name: 'Armor Class', type: 'Misc', value: '-6', requires: 'Companion Class' } },
  ],
  isDoubleWeapon: false, doubleSecondary: null,
};
const HEAVY_SHIELD = {
  id: 'f7eff563-0fe8-480b-9cf0-7c96433d0f91', internalId: 'ID_FMP_ARMOR_8', name: 'Heavy Shield', category: 'armor',
  magicItemType: null, itemSlot: 'Off-hand', level: null, weaponGroup: null, weaponProperties: null, handsRequired: null,
  weaponCategory: null, proficiencyBonus: null, armorType: 'Shield', armorCategory: 'Heavy Shields', armorWorn: null,
  armorBonus: null, shieldBonus: 2, checkPenalty: -2, speedPenalty: null, enhancement: null, implementGroup: null,
  implementEquiv: null, implementFor: null, goldCost: 10, property: null, alternateSlot: null,
  rawRules: [
    { tag: 'statadd', attrs: { name: 'Heavy Shield Defense Bonus', value: '+2' } },
    { tag: 'statadd', attrs: { name: 'Armor Class', type: 'Shield', value: '+Heavy Shield Defense Bonus', requires: 'Shield Proficiency (Heavy)' } },
    { tag: 'statadd', attrs: { name: 'Reflex Defense', type: 'Shield', value: '+Heavy Shield Defense Bonus', requires: 'Shield Proficiency (Heavy)' } },
    { tag: 'statadd', attrs: { name: 'Shield Bonus', type: 'Shield Contribution', value: '2' } },
    { tag: 'statadd', attrs: { name: 'Armor Penalty', type: 'Heavy Shields', value: '-2' } },
  ],
  isDoubleWeapon: false, doubleSecondary: null,
};
const DETAILS = new Map<string, Any>([[CHAINMAIL.id, CHAINMAIL], [HEAVY_SHIELD.id, HEAVY_SHIELD]]);

/** Serve the store's equipment-details reads from DETAILS (or refuse them), item sets empty, the rest to the harness. */
function serveDetails(opts: { reject?: boolean } = {}) {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const url = typeof input === 'string' ? input : input.url;
    const path = new URL(url, 'https://heroic4e.com').pathname;
    if (path === '/api/interpreter/equipment-details') {
      if (opts.reject) throw new TypeError('Failed to fetch');
      const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
      return new Response(JSON.stringify({ items: ids.map(id => DETAILS.get(id)).filter(Boolean) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (path === '/api/interpreter/item-sets') {
      return new Response(JSON.stringify({ membership: {}, sets: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return inner(input, init);
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = inner; } };
}

/** The imported fighter: bare rows, the shape a .dnd4e import writes (id, internal id, name, slot — nothing else). */
const importedFighter = () => ({
  version: 3, level: 10, classInternalId: FIGHTER,
  baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 10 },
  resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {},
  selectedEquipment: [
    { id: CHAINMAIL.id, internalId: CHAINMAIL.internalId, name: 'Chainmail', equippedSlot: 'armor', acquiredFree: true },
    { id: HEAVY_SHIELD.id, internalId: HEAVY_SHIELD.internalId, name: 'Heavy Shield', equippedSlot: 'shield', acquiredFree: true },
  ],
});

test('the delve seat derives an imported character with its bare armour healed — AC counts the chainmail and the shield', async () => {
  const net = serveDetails();
  try {
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const derived: Any = await deriveCharacterSnapshot(importedFighter());
    assert.equal(derived.status, 'resolved', JSON.stringify(derived.reasons));
    const rows = derived.payload.selectedEquipment as Any[];
    const armor = rows.find(r => r.name === 'Chainmail');
    const shield = rows.find(r => r.name === 'Heavy Shield');
    assert.equal(armor.armorBonus, 6, 'the derived payload (the run clone) carries the healed base');
    assert.equal(armor.armorType, 'Heavy');
    assert.equal(armor.armorCategory, 'Chain');
    assert.equal(shield.shieldBonus, 2);
    // 10 + half level 5 + chainmail 6 + heavy shield 2 (heavy armour: no Dex or Int) — was 15 with the rows bare.
    assert.equal(derived.stamp.defenses.ac, 23);
    assert.equal(derived.stamp.defenses.reflex, 10 + 5 + 0 + 2, 'the shield reaches Reflex too');
    // Nothing the player chose moved.
    assert.deepEqual(rows.map(r => [r.name, r.equippedSlot]), [['Chainmail', 'armor'], ['Heavy Shield', 'shield']]);
  } finally { net.restore(); }
});

test('an equipment-details outage still seats the character — it keeps its bare rows and says so', async () => {
  const net = serveDetails({ reject: true });
  try {
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const derived: Any = await deriveCharacterSnapshot(importedFighter());
    assert.equal(derived.status, 'resolved', 'a failed enrichment read is never a refused seat');
    const armor = (derived.payload.selectedEquipment as Any[]).find(r => r.name === 'Chainmail');
    assert.equal(armor.armorBonus, undefined, 'kept what it was saved with');
    assert.ok((derived.warnings ?? []).some((w: Any) => /equipment-details|equipment rules/.test(w.stage)), JSON.stringify(derived.warnings));
  } finally { net.restore(); }
});

test('the heroSetup reads the healed rows: the delve seat\'s defenses are the derived stamp\'s', async () => {
  // loadHeroSetup takes `derived.stamp` and `derived.payload` as they are (heroSetup.ts), so the seat's AC is the
  // number above. The pure builder half, fed that stamp, carries it into the engine's setup unchanged.
  const net = serveDetails();
  try {
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const { buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
    const derived: Any = await deriveCharacterSnapshot(importedFighter());
    const seat = { id: 'tok-grom', characterId: 'c1', ownerUid: 'u1', pos: { x: 1, y: 1, elev: 0 }, controller: 'host' as const };
    const built = buildHeroSetup({ name: 'Grom', level: 10, className: 'Fighter', payload: derived.payload }, derived.stamp, new Map(), seat);
    assert.equal(built.setup.defenses.ac, 23);
    assert.equal(built.setup.shield, 'heavy', 'the seat sees the shield it is carrying');
  } finally { net.restore(); }
});
