/**
 * 0.8.353 (lane T-LOOT; Nov 6 decision 2 — sMrkz4pD43ACU10q7P00: "How do I give my fighter the Belt of Vigor he
 * found in the strongbox?").
 *
 * The delve works out what a found item does on a hero by deriving the hero's run copy before and after the item goes
 * in its slot (proving/lootEquip.ts `planLootEquip`, with the builder's own `deriveCharacterSnapshot`). This runs that
 * plan through the REAL derivation for a level-1 fighter and the strongbox's Belt of Vigor (heroic tier): the waist row
 * the plan adds is a bare compendium row (id, internal id, name, slot), the builder fills its rules from the equipment
 * details, and the stamp's healing surge value goes up by the belt's +1 — the number the engine then adds to the hero.
 * With the fighter's own waist item in the slot, Give carries it and Equip swaps it (the other item's numbers come out).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/t-loot-belt-of-vigor-1106.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';
const HUMAN = 'ID_FMP_RACE_7';

// prod POST /api/interpreter/equipment-details (2026-11-06) for a27cc6ca-8877-455f-9854-0b2ef9fe58b3.
const BELT = {
  id: 'a27cc6ca-8877-455f-9854-0b2ef9fe58b3', internalId: 'ID_FMP_MAGIC_ITEM_1110', name: 'Belt of Vigor (heroic tier)',
  category: 'item', magicItemType: 'Waist Slot Item', itemSlot: 'Waist', level: 2, weaponGroup: null, weaponProperties: null,
  handsRequired: null, weaponCategory: null, proficiencyBonus: null, armorType: null, armorCategory: null, armorWorn: null,
  armorBonus: null, shieldBonus: null, checkPenalty: null, speedPenalty: null, enhancement: null, implementGroup: null,
  implementEquiv: null, implementFor: null, goldCost: 520, property: 'You gain a +1 item bonus to your healing surge value.', alternateSlot: null,
  rawRules: [
    { tag: 'statadd', attrs: { name: 'Belt of Vigor (heroic tier)', value: '+1' } },
    { tag: 'statadd', attrs: { name: 'Healing Surge Value', type: 'item', value: '+Belt of Vigor (heroic tier)' } },
  ],
  isDoubleWeapon: false, doubleSecondary: null,
};
// A stand-in waist item of the fighter's own (+1 Fortitude), to show Equip taking it out of the numbers.
const OWN_BELT = {
  ...BELT, id: 'probe-own-belt', internalId: 'PROBE_OWN_BELT', name: 'Probe Belt of Fortitude', goldCost: 100,
  property: 'Gain a +1 item bonus to Fortitude.',
  rawRules: [{ tag: 'statadd', attrs: { name: 'Fortitude Defense', type: 'item', value: '+1' } }],
};
const DETAILS = new Map<string, Any>([[BELT.id, BELT], [OWN_BELT.id, OWN_BELT]]);

function serveDetails() {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const url = typeof input === 'string' ? input : input.url;
    const path = new URL(url, 'https://heroic4e.com').pathname;
    if (path === '/api/interpreter/equipment-details') {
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

const fighter = (rows: Any[]) => ({
  version: 3, level: 1, classInternalId: FIGHTER, raceInternalId: HUMAN,
  baseAbilities: { Str: 18, Con: 14, Dex: 12, Int: 10, Wis: 12, Cha: 10 },
  resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {}, selectedEquipment: rows,
});
const BELT_VIEW: Any = {
  id: 'loot-1', name: BELT.name, source: { kind: 'objective', key: 'objective', label: 'the strongbox' },
  entryId: BELT.id, internalId: BELT.internalId, level: 2, slot: 'waist', itemType: 'Waist Slot Item',
  heldBy: null, equipped: false, keptBy: [],
};

test("the strongbox's Belt of Vigor on a level-1 fighter: the sheet's own math says +1 healing surge value", async () => {
  const net = serveDetails();
  try {
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const { planLootEquip } = await import('../../packages/client/src/proving/lootEquip.js');
    const derive = async (p: Any) => {
      const r: Any = await deriveCharacterSnapshot(JSON.parse(JSON.stringify(p)));
      assert.equal(r.status, 'resolved', JSON.stringify(r.reasons));
      return r.stamp;
    };
    const cards = async () => [{ id: BELT.id, internalId: BELT.internalId, name: BELT.name, level: 2, fields: { Property: BELT.property, 'Item Slot': 'Waist' } }];
    const bare = await derive(fighter([]));
    assert.ok(typeof bare.surgeValue === 'number' && bare.surgeValue > 0, 'a surge value is stamped');

    // Waist free: Give wears it.
    const hero = { id: 'f', name: 'Core Shield Fighter', level: 1, className: 'Fighter', powerIds: [], payload: fighter([]), worn: [] };
    const plan: Any = await planLootEquip(hero, BELT_VIEW, false, { derive, cards });
    assert.equal(plan.kind, 'wear', plan.why);
    assert.equal(plan.equip.slot, 'waist');
    assert.deepEqual(plan.equip.delta, { surgeValue: 1 }, 'the belt changes the healing surge value by +1 and nothing else');

    // The fighter's own waist item in the slot: Give carries it; Equip swaps it, its +1 Fortitude out of the numbers.
    const own = { id: OWN_BELT.id, internalId: OWN_BELT.internalId, name: OWN_BELT.name, equippedSlot: 'waist', acquiredFree: true };
    const belted = { ...hero, payload: fighter([own]) };
    const carried: Any = await planLootEquip(belted, BELT_VIEW, false, { derive, cards });
    assert.equal(carried.kind, 'carry');
    assert.match(carried.why, /waist slot is taken \(Probe Belt of Fortitude\)/);
    const swapped: Any = await planLootEquip(belted, BELT_VIEW, true, { derive, cards });
    assert.equal(swapped.kind, 'wear', swapped.why);
    assert.deepEqual(swapped.equip.delta, { surgeValue: 1, defenses: { fort: -1 } });
    assert.equal(swapped.equip.replaces, 'Probe Belt of Fortitude');
  } finally {
    net.restore();
  }
});
