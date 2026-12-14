/**
 * The equipment heal survives the order its reads land in (0.8.318 review).
 *
 * An imported or older save carries BARE equipped rows — an id and a name, no armor bonus, no armor type. Two
 * background reads bring them up to date: the rules refresh (refreshItemRawRules — rules AND, for a bare row, the
 * base fields) and the Property pass (hydratePropertyEffects). The Property pass replaces every equipped row
 * object; when it landed first, the rules refresh looked for its bare rows by OBJECT, found none, and never healed
 * the base — Dwrf_Axe's chainmail and heavy shield stayed out of AC (15 where the Character Builder says 23), and
 * the .dnd4e export, which waits for these reads, waited and then wrote 15.
 *
 * Both orders are forced here with the store's own reads answered inline (details copied from
 * /api/interpreter/equipment-details), and the export's wait (`equipmentHydrated`) is the one awaited.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

const FIGHTER = 'ID_FMP_CLASS_3';
type Any = any;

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

/** Wrap the harness fetch: the store's equipment-details reads are answered from DETAILS, call `slowCall` held back
 *  `delayMs` so the other read lands first; item sets answer empty. Everything else goes to the harness. */
function installFetch(slowCall: number, delayMs: number) {
  const inner = globalThis.fetch;
  const landed: number[] = [];
  let calls = 0;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const url = typeof input === 'string' ? input : input.url;
    const path = new URL(url, 'https://heroic4e.com').pathname;
    if (path === '/api/interpreter/equipment-details') {
      const n = calls++;
      const ids: string[] = JSON.parse(init?.body ?? '{}').ids ?? [];
      if (n === slowCall) await new Promise(r => setTimeout(r, delayMs));
      landed.push(n);
      return new Response(JSON.stringify({ items: ids.map(id => DETAILS.get(id)).filter(Boolean) }),
        { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (path === '/api/interpreter/item-sets') {
      return new Response(JSON.stringify({ membership: {}, sets: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return inner(input, init);
  }) as typeof fetch;
  return { landed, restore: () => { globalThis.fetch = inner; } };
}

async function importedFighterWithBareArmor(slowCall: number) {
  const net = installFetch(slowCall, 300);
  try {
    setActivePinia(createPinia());
    localStorage.clear();
    const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
    const store: Any = useBuilderV3Store();
    await store.init();
    const ok = await store.restoreFromPayload({
      version: 3, level: 10, classInternalId: FIGHTER,
      baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 10 },
      resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {},
      // Bare rows, the shape a .dnd4e import writes: no base fields, no rules.
      selectedEquipment: [
        { id: CHAINMAIL.id, internalId: CHAINMAIL.internalId, name: 'Chainmail', equippedSlot: 'armor' },
        { id: HEAVY_SHIELD.id, internalId: HEAVY_SHIELD.internalId, name: 'Heavy Shield', equippedSlot: 'shield' },
      ],
    }, 'bare armor', null);
    assert.equal(ok, true, `restore failed — ${store.error}`);
    assert.equal(store.equipmentHydrating, true, 'the reads are out when the restore returns');
    // The export's own wait.
    assert.equal(await store.equipmentHydrated(10_000), true);
    store.recompute();
    return { store, landed: net.landed };
  } finally {
    net.restore();
  }
}

const row = (store: Any, name: string) => store.selectedEquipmentList.find((e: Any) => e.name === name);
const acTerms = (store: Any) => (store.context.statBonuses.get('AC') ?? [])
  .filter((b: Any) => b.type === 'armor' || b.type === 'shield').map((b: Any) => `${b.type} ${b.value}`).sort();

for (const [label, slowCall] of [['the Property pass lands first', 0], ['the rules refresh lands first', 1]] as const) {
  test(`bare armor heals whichever read lands first — ${label}`, async () => {
    const { store, landed } = await importedFighterWithBareArmor(slowCall);
    assert.deepEqual(landed, slowCall === 0 ? [1, 0] : [0, 1], 'the forced order held');
    assert.equal(row(store, 'Chainmail')?.armorBonus, 6, 'the chainmail took its armor bonus');
    assert.equal(row(store, 'Chainmail')?.armorType, 'Heavy');
    assert.equal(row(store, 'Heavy Shield')?.shieldBonus, 2, 'the shield took its shield bonus');
    assert.ok((row(store, 'Chainmail')?.rawRules ?? []).length > 0, 'and its rules');
    assert.ok(Array.isArray(row(store, 'Chainmail')?.propertyEffects), 'and the Property pass still ran');
    assert.deepEqual(acTerms(store), ['armor 6', 'shield 2'], 'both reach AC');
  });
}
