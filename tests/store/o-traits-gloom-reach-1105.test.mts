/**
 * 0.8.351 (O-TRAITS — mmPvpUic2JpWNR7aqtdI: "Spirit Flay rejected a target 2 squares away … Out of reach
 * (reach 1, distance 2)", owed from 0.8.348 D-TRAITS, which never read the reported character). The saved character was read
 * (Nov 5, scripts/qa-tmp/dump-character-equipment.mjs; shapes only): a level-11 drow Gloom-pact hexblade holding the
 * pact weapon as the WEAPON row — ID_FMP_WEAPON_163 "Scourge of Exquisite Agony", Flail, One-Handed, weaponProperties
 * "Reach", main hand — and a Rowan wand (ID_FMP_SUPERIOR_IMPLEMENT_122, +3) in the off hand. Not the item row D-TRAITS
 * feared (no weapon fields).
 *
 * This test is that SHAPE (no player's save): the builder's rows, the delve seat built from them (after T-HEXBLADE's
 * `requires` fix to the granted-feature walk), Spirit Flay legal at distance 2 through the engine, and the sheet's card
 * printing "Melee weapon, reach 2" (utils/weaponReach.ts — "the sheet prints no reach").
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;

const HEXBLADE = 'ID_FMP_CLASS_793';
const DROW = 'ID_FMP_RACE_16';
const GLOOM = 'ID_FMP_TRAIT_PACKAGE_827';
const SPIRIT_FLAY = 'Spirit Flay';

const SCOURGE = {
  id: '3cf02d26-64a8-4c30-b4c1-87d5dc020644', internalId: 'ID_FMP_WEAPON_163', name: 'Scourge of Exquisite Agony',
  weaponCategory: 'Military Melee', weaponGroup: 'Flail', handsRequired: 'One-Handed', weaponProperties: 'Reach', rawRules: [],
  equippedSlot: 'mainHand', acquiredFree: true, grantedBy: 'ID_HOS_GLOOM_PACT_WEAPON_ITEM', goldCost: 0,
};
const ROWAN_WAND = {
  id: '02e6500a-0b8c-4ea5-9eb8-9cf7c04fcdfe', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_122', name: 'Rowan wand',
  weaponGroup: 'Wand', itemSlot: 'Off-hand', weaponProperties: 'Distant, Energized (lightning)', goldCost: 15, rawRules: [],
  equippedSlot: 'offHand',
};

function gloomHexblade(level = 11) {
  return {
    version: 3, level, classInternalId: HEXBLADE, raceInternalId: DROW,
    baseAbilities: { Str: 10, Con: 13, Dex: 14, Int: 10, Wis: 10, Cha: 18 },
    resolvedChoices: {
      'Race Ability Bonus:ID_FMP_RACE_16': 'Charisma',
      'Trait Package:ID_WOG_HEXBLADE_CLASS_FEATURE_0': GLOOM,
      ...(level >= 4 ? { 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:0': 'Cha', 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:1': 'Con' } : {}),
      ...(level >= 8 ? { 'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:0': 'Cha', 'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:1': 'Con' } : {}),
    },
    trainedSkills: ['Arcana', 'Intimidate', 'Stealth', 'Thievery'], selectedFeats: [], selectedPowers: {},
    selectedEquipment: [SCOURGE, ROWAN_WAND], grantedEquipmentSeen: [SCOURGE.grantedBy],
  };
}

async function restoredStore(payload: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  assert.ok(await store.restoreFromPayload(structuredClone(payload), 'gloom-hexblade-shape', null), store.error ?? 'restore failed');
  store.recompute();
  return store;
}

test('the reported shape on the sheet: the scourge row keeps its Reach property, and a melee weapon card reads "Melee weapon, reach 2"', async () => {
  const { weaponReach, withReach } = await import('../../packages/client/src/utils/weaponReach.js');
  const store = await restoredStore(gloomHexblade());
  const rows = store.selectedEquipmentList as Any[];
  const main = rows.find(e => e.equippedSlot === 'mainHand');
  assert.equal(main?.internalId, 'ID_FMP_WEAPON_163');
  assert.match(String(main.weaponProperties ?? ''), /\bReach\b/);
  const reach = weaponReach({ name: main.name, weaponGroup: main.weaponGroup, properties: main.weaponProperties },
    [], { name: 'Rowan wand', weaponGroup: 'Wand', properties: ROWAN_WAND.weaponProperties });
  assert.deepEqual(reach, { reach: 2, why: "Scourge of Exquisite Agony's Reach property", fromProperty: true });
  assert.equal(withReach('Melee weapon', reach), 'Melee weapon, reach 2');
  // A ranged or close range line is never touched; an ordinary weapon gives nothing.
  assert.equal(withReach('Ranged 10', reach), 'Ranged 10');
  assert.equal(weaponReach({ name: 'Longsword', weaponGroup: 'Heavy Blade', properties: 'Versatile' }), null);
});

test('the reported shape in the delve: the seat holds the scourge at reach 2, and Spirit Flay reaches a creature 2 squares away', async () => {
  const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
  const { loadHeroSources, buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
  const { fetchPowerDetails } = await import('../../packages/client/src/utils/powerDetails.js');
  const { encounter, monster, runner } = await import('../../packages/shared/tests/combat/harness.js');
  const derived: Any = await deriveCharacterSnapshot(gloomHexblade());
  const [details, sources] = await Promise.all([fetchPowerDetails(derived.payload, derived.stamp.grantedPowers), loadHeroSources(derived.payload, 11)]);
  const seat: Any = { id: 'hex', characterId: 'c1', uid: 'u1', name: 'Hex' };
  const built = buildHeroSetup({ name: 'Hex', level: 11, className: 'Hexblade', payload: derived.payload }, derived.stamp, details, seat, sources);
  assert.equal(built.setup.weapon?.name, 'Scourge of Exquisite Agony');
  assert.equal(built.setup.weapon?.reach, 2);
  // T-HEXBLADE: only the Gloom pact's features are on the seat (the all-six-pacts walk is gone).
  assert.ok(!built.lines.some((l: Any) => /^(?:Fey|Infernal|Star|Elemental) Pact (?:Boon|Reward|Weapon)/.test(l.source)), 'no other pact');
  const flay = built.setup.powers.find((p: Any) => p.name === SPIRIT_FLAY);
  assert.ok(flay, `Spirit Flay is on the seat: ${built.setup.powers.map((p: Any) => p.name).join(', ')}`);
  assert.equal(flay.area.kind, 'melee');

  const r = runner(encounter({ combatants: [
    { ...built.setup, id: 'hex', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'host' } as Any,
    monster('orc', { pos: { x: 4, y: 2, elev: 0 }, level: 11, maxHp: 200 }),
  ] }));
  r.start();
  const legal = r.check({ type: 'Attack', actorId: 'hex', powerId: flay.id, targetIds: ['orc'] } as Any);
  assert.equal(legal.legal, true, legal.legal ? '' : legal.reasons.join('; '));
});

test('the sheet composable itself: heldWeaponReach() reads the store rows (main hand first)', async () => {
  const { effectScope } = await import('vue');
  await restoredStore(gloomHexblade());

  const { useSheetPowerCards } = await import('../../packages/client/src/composables/useSheetPowerCards.js');
  const scope = effectScope();
  const cards: Any = scope.run(() => useSheetPowerCards({ manualLoad: true }))!;
  try {
    assert.deepEqual(cards.heldWeaponReach(), { reach: 2, why: "Scourge of Exquisite Agony's Reach property", fromProperty: true });
  } finally { scope.stop(); }
});
