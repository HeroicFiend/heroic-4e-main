/**
 * 0.8.342 — a user's level-15 infernal-pact Hexblade: Soul Eater with the Blade of Annihilation and an Accurate rod
 * carrying Rod of the Infernal +3. The offline WotC Character Builder reads +21 and 1d12+22:
 *   attack  +6 Cha, +7 half level, +2 proficiency, +3 off-hand enhancement, +2 feat, +1 superior implement
 *   damage  +6 Cha, +9 Pact Reward, +3 off-hand enhancement, +2 feat, +2 item (Iron Armbands of Power)
 * — the last four "(Infernal Pact Weapon)": the pact-weapon class feature carries the weapon's whole share of the
 * implement (`ID_WOG_HEXBLADE_TRAIT_WEAPON_2[,ID_FMP_CLASS_7]:attack|damage`, gated `WearingPactBlade&WearingRod…`).
 * The sheet read 1d12+8 before 0.8.340 and +13 + Pact Reward after it. Four links were missing:
 *   1. WearingPactBlade — granted by the pact ITEM in the CB; the character holds the item's base weapon row, which
 *      carried no rules (migration 085 gives the six base rows the item's flag);
 *   2. the rod's "Offhand Implement Bonus +3" — dropped by the equipped-item filter;
 *   3. the feats the lines are gated on (Rod Expertise, Implement Focus (Rod), Superior Implement Training) — the
 *      class features evaluate before the feat pass, so the gate read "not taken";
 *   4. the bucket token "ID_WOG_HEXBLADE_TRAIT_WEAPON_2" names the WEAPON in hand, and the power math read id
 *      tokens as class or power names only.
 *
 * The payload is the character's SHAPE (class, race, ability picks, feats, gear), not the player's save. The
 * pact weapon's equipment-details answer is served with the rule migration 085 adds (read from the migration), as
 * the API serves it once the migration is applied.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;

const HEXBLADE = 'ID_FMP_CLASS_793';
const TIEFLING = 'ID_FMP_RACE_8';
const PACT_WEAPON = 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2';

// Migration 085's own ids and node: the stub below serves exactly what the migrated API serves.
const MIGRATION = readFileSync(new URL('../../packages/db/migrations/085_pact_weapon_wearing_flag.sql', import.meta.url), 'utf8');
const MIGRATED_IDS = [...MIGRATION.matchAll(/^\s+'(ID_[A-Z0-9_]+)',?$/gm)].map(m => m[1]);
const MIGRATED_NODE = JSON.parse(/'\[(\{"tag":"grant".*?\})\]'::jsonb/.exec(MIGRATION)![1]);

const ROD_RULES = [
  { tag: 'statadd', attrs: { name: 'implement:attack(Accurate rod)', type: 'Superior Implement', value: '+1', requires: 'Superior Implement Training (Accurate rod)' } },
  { tag: 'grant', attrs: { name: 'WearingRod', type: 'Category' } },
  { tag: 'grant', attrs: { name: 'WearingAccurateRod', type: 'Category' } },
];
const ROD_OF_THE_INFERNAL = {
  id: 'a8c4309c-ae98-4b2e-bfa8-3319d98e15bc', internalId: 'ID_FMP_MAGIC_ITEM_2877', name: 'Rod of the Infernal +3',
  enhancement: 3, goldCost: 17000, compatibility: { type: 'Rod' },
  rawRules: [{ tag: 'statadd', attrs: { name: 'Offhand Implement Bonus', value: '+3' } }, { tag: 'grant', attrs: { name: 'WearingRod', type: 'Category' } }],
};
// The pact weapon as the builder adds it (ensureGrantedEquipment): the item's base weapon row, under the item's name.
const BLADE = {
  id: '66716610-e461-42cd-aa09-adf8df658538', internalId: PACT_WEAPON, name: 'Blade of Annihilation',
  weaponCategory: 'Military Melee', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed', rawRules: [],
  equippedSlot: 'mainHand', acquiredFree: true, grantedBy: 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2_ITEM', goldCost: 0,
};
const ROD = {
  id: '55a39b55-0c52-4a9f-b18b-2efab2edfd6a', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_104', name: 'Accurate rod',
  weaponGroup: 'Rod', weaponProperties: 'Accurate', itemSlot: 'Off-hand', equipmentMode: 'implement', goldCost: 25,
  rawRules: ROD_RULES, equippedSlot: 'implement', acquiredFree: true, enchantment: ROD_OF_THE_INFERNAL,
};
const ARMBANDS = {
  id: '6a4727ef-1999-423d-ae32-c3eccd68c3d1', internalId: 'ID_FMP_MAGIC_ITEM_3234', name: 'Iron Armbands of Power (heroic tier)',
  magicItemType: 'Arms Slot Item', equippedSlot: 'arms', goldCost: 1800,
  rawRules: [{ tag: 'statadd', attrs: { name: 'melee:damage', type: 'item', value: '+2' } }],
};
const FEATS = [
  { id: 'f1', internalId: 'ID_INTERNAL_FEAT_IMPLEMENT_FOCUS_(ROD)', name: 'Implement Focus (Rod)' },
  { id: 'f2', internalId: 'ID_FMP_FEAT_3522', name: 'Rod Expertise' },
  { id: 'f3', internalId: 'ID_INTERNAL_FEAT_SUPERIOR_IMPLEMENT_TRAINING_(ACCURATE_ROD)', name: 'Superior Implement Training (Accurate rod)' },
];

/** Cha 16 +2 racial +1 at 4/8/14 +1 at 11 = 22; Con 14 +2 (the Tiefling's pick) +1 at 4/8/14 +1 at 11 = 20. */
function hexblade(equipment: Any[]) {
  return {
    version: 3, level: 15, classInternalId: HEXBLADE, raceInternalId: TIEFLING,
    baseAbilities: { Str: 10, Con: 14, Dex: 14, Int: 10, Wis: 11, Cha: 16 },
    resolvedChoices: {
      'Race Ability Bonus:ID_FMP_RACE_8': 'Constitution',
      'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:0': 'Cha', 'Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:1': 'Con',
      'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:0': 'Cha', 'Ability Increase (Level 8):ID_INTERNAL_LEVEL_8:1': 'Con',
      'Ability Increase (Level 14):ID_INTERNAL_LEVEL_14:0': 'Cha', 'Ability Increase (Level 14):ID_INTERNAL_LEVEL_14:1': 'Con',
      'Trait Package:ID_WOG_HEXBLADE_CLASS_FEATURE_0': 'ID_WOG_HEXBLADE_TRAIT_PACKAGE_2',
    },
    trainedSkills: [], selectedFeats: FEATS, selectedPowers: {},
    selectedEquipment: equipment, grantedEquipmentSeen: ['ID_WOG_HEXBLADE_TRAIT_WEAPON_2_ITEM'],
  };
}

const SOUL_EATER_FIELDS = {
  'Power Usage': 'At-Will', 'Action Type': 'Standard Action', 'Attack Type': 'Melee weapon',
  Keywords: 'Arcane, Implement, Necrotic, Weapon', Target: 'One creature', Attack: 'Charisma vs. AC',
  Hit: '1[W] + Charisma modifier necrotic damage, and you gain a +2 power bonus to your next attack roll against the target before the end of your next turn.\rLevel 21: 2[W] + Charisma modifier necrotic damage.',
  Class: 'Warlock',
};
const SOUL_EATER = {
  id: 'ID_FMP_POWER_13680', name: 'Soul Eater', keywords: ['Arcane', 'Implement', 'Necrotic', 'Weapon'],
  attackType: 'Melee weapon', className: 'Warlock', usage: 'At-Will', fields: SOUL_EATER_FIELDS,
};
const ELDRITCH_BOLT = {
  id: 'ID_FMP_POWER_13634', name: 'Eldritch Bolt', keywords: ['Arcane', 'Implement'], attackType: 'Ranged 10',
  className: 'Warlock', usage: 'At-Will',
  fields: { Attack: 'Charisma vs. Reflex', Hit: '1d10 + Charisma modifier damage.\rLevel 21: 2d10 + Charisma modifier damage.' },
};

/** The migrated API's equipment-details: the six pact weapons' base rows carry migration 085's grant. */
function serveMigratedPactWeapons() {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: Any, init?: Any) => {
    const res = await inner(input, init);
    const url = typeof input === 'string' ? input : input.url;
    if (!url.includes('/api/interpreter/equipment-details') || !res.ok) return res;
    const body = await res.json();
    for (const it of body.items ?? []) {
      if (MIGRATED_IDS.includes(it.internalId) && !(it.rawRules ?? []).some((n: Any) => n.attrs?.name === 'WearingPactBlade')) {
        it.rawRules = [...(it.rawRules ?? []), MIGRATED_NODE];
      }
    }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { restore: () => { globalThis.fetch = inner; } };
}

const tick = () => new Promise(r => setTimeout(r, 50));
async function eventually<T>(fn: () => T, timeoutMs = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return fn();
    await tick();
  }
}

async function restoredStore(payload: Any) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  assert.ok(await store.restoreFromPayload(structuredClone(payload), 'kardu', null), store.error ?? 'restore failed');
  // The load-time heal re-reads an equipped blade's (empty) saved rules; let it land.
  const blade = () => store.selectedEquipmentList.find((e: Any) => e.internalId === PACT_WEAPON);
  if (blade()?.equippedSlot) await eventually(() => (blade()?.rawRules ?? []).length > 0);
  store.recompute();
  return store;
}

async function powerMath() {
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm = scope.run(() => usePowerMath())!;
  return { pm, stop: () => scope.stop() };
}

const termsOf = (terms: Any[]) => terms.map(t => `${t.value > 0 ? '+' : ''}${t.value} ${t.label}`).join(', ');

test('migration 085 covers the six pact weapons, once each', () => {
  assert.deepEqual([...MIGRATED_IDS].sort(), [
    'ID_FMP_WEAPON_163', 'ID_FMP_WEAPON_171',
    'ID_WOG_HEXBLADE_TRAIT_WEAPON_1', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_2', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_3', 'ID_WOG_HEXBLADE_TRAIT_WEAPON_4',
  ]);
  assert.deepEqual(MIGRATED_NODE, { tag: 'grant', attrs: { name: 'WearingPactBlade', type: 'Category' } });
});

test('Soul Eater with the Blade of Annihilation: the sheet reads +21 and 1d12+22, as the Character Builder does', async () => {
  const net = serveMigratedPactWeapons();
  try {
    const store = await restoredStore(hexblade([BLADE, ROD, ARMBANDS]));
    assert.equal(store.context.stats.get('Offhand Implement Bonus'), 3, "the rod's enhancement reaches the pact weapon's stat");
    const { pm, stop } = await powerMath();
    try {
      await eventually(() => pm.weapon.value?.name === 'Blade of Annihilation' && pm.weapon.value?.damageDice && pm.implement.value ? true : null);
      assert.equal(pm.weapon.value?.damageDice, '1d12');
      const wu = pm.workupFor(SOUL_EATER);
      const atk = termsOf(wu.attack?.terms ?? []);
      assert.equal(wu.attack?.total, 21, atk);
      const has = (terms: Any[], value: number, re: RegExp) => terms.some(t => t.value === value && re.test(t.label));
      assert.ok(has(wu.attack!.terms, 2, /proficiency/), atk);
      assert.ok(has(wu.attack!.terms, 3, /Infernal Pact Weapon \(off-hand enhancement\)/), atk);
      assert.ok(has(wu.attack!.terms, 2, /Infernal Pact Weapon \(Feat\)/), atk);
      assert.ok(has(wu.attack!.terms, 1, /Infernal Pact Weapon \(Superior Implement\)/), atk);
      const dmg = termsOf(wu.damage?.terms ?? []);
      assert.equal(wu.damage?.expression, '1d12+22', dmg);
      assert.ok(has(wu.damage!.terms, 9, /Pact Reward/), dmg);
      assert.ok(has(wu.damage!.terms, 3, /off-hand enhancement/), dmg);
      assert.ok(has(wu.damage!.terms, 2, /Infernal Pact Weapon \(Feat\)/), dmg);
      assert.ok(has(wu.damage!.terms, 2, /Iron Armbands/), dmg);
      // The rod's own implement attack is untouched: its +3, Rod Expertise +2, Accurate +1; Implement Focus +2 and the
      // Pact Reward on the damage.
      const bolt = pm.workupFor(ELDRITCH_BOLT);
      assert.equal(bolt.attack?.total, 6 + 7 + 3 + 2 + 1, termsOf(bolt.attack?.terms ?? []));
      assert.equal(bolt.damage?.expression, '1d10+20', termsOf(bolt.damage?.terms ?? []));
    } finally { stop(); }
  } finally { net.restore(); }
});

test('the pact weapon\'s bonuses stay on the pact weapon: a longsword in hand gets none of them', async () => {
  const net = serveMigratedPactWeapons();
  try {
    const LONGSWORD = { id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed', equippedSlot: 'mainHand' };
    const store = await restoredStore(hexblade([LONGSWORD, { ...BLADE, equippedSlot: undefined }, ROD, ARMBANDS]));
    const { pm, stop } = await powerMath();
    try {
      await eventually(() => pm.weapon.value?.name === 'Longsword' && pm.weapon.value?.damageDice ? true : null);
      const wu = pm.workupFor(SOUL_EATER);
      assert.ok(!(wu.attack?.terms ?? []).some((t: Any) => /Infernal Pact Weapon/.test(t.label)), termsOf(wu.attack?.terms ?? []));
      assert.ok(!(wu.damage?.terms ?? []).some((t: Any) => /Infernal Pact Weapon/.test(t.label)), termsOf(wu.damage?.terms ?? []));
      assert.equal(store.context.grantedNames.has('WearingPactBlade'), false, 'a pact weapon in the pack is not in hand');
    } finally { stop(); }
  } finally { net.restore(); }
});

test('the delve seat carries the same bonuses — and the first main-hand row is the weapon in hand', async () => {
  const net = serveMigratedPactWeapons();
  try {
    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const { buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
    // A user's save also files the rod under the main hand, after the blade (in weapon mode), as well as in the
    // implement slot: the first main-hand row is the one the sheet and the delve swing, and the stamp agrees.
    const derived: Any = await deriveCharacterSnapshot(hexblade([BLADE, ARMBANDS, { ...ROD, id: `${ROD.id}#2`, equippedSlot: 'mainHand', equipmentMode: 'weapon' }, ROD]));
    assert.equal(derived.status, 'resolved', JSON.stringify(derived.reasons));
    const riders = (derived.stamp.attackRiders as Any[]).filter(r => /^Infernal Pact Weapon/.test(r.src));
    const rider = (t: string, src: RegExp) => riders.filter(r => r.t === t && src.test(r.src)).reduce((m, r) => Math.max(m, r.v), 0);
    assert.equal(rider('attack', /off-hand enhancement/), 3, JSON.stringify(riders));
    assert.equal(rider('attack', /\(Feat\)/), 2);
    assert.equal(rider('attack', /Superior Implement/), 1);
    assert.equal(rider('damage', /off-hand enhancement/), 3);
    assert.equal(rider('damage', /\(Feat\)/), 2);
    assert.ok(riders.every(r => r.w === 'weapon'), 'stamped off the weapon hand');

    const BLADE_CARD = { Damage: '1d12', 'Proficiency Bonus': '2', 'Weapon Category': 'Military Melee', Group: 'Heavy Blade', 'Hands Required': 'One-Handed' };
    const seat = { id: 'tok-kardu', characterId: 'c1', ownerUid: 'u1', pos: { x: 1, y: 1, elev: 0 }, controller: 'host' as const };
    const built = buildHeroSetup({ name: 'Kardu', level: 15, className: 'Hexblade', payload: derived.payload }, derived.stamp,
      new Map([[SOUL_EATER.id, { fields: SOUL_EATER_FIELDS }]]) as never, seat,
      { features: [], items: [{ id: BLADE.id, name: BLADE.name, fields: BLADE_CARD, enhancement: 0, slot: 'mainHand', hasBuilderRules: false }] });
    const card: Any = built.setup.powers.find((p: Any) => p.name === 'Soul Eater');
    assert.ok(card?.attack, JSON.stringify(built.setup.powers.map((p: Any) => p.name)));
    // The printed part of the roll: Cha 6 + half level 7 + the blade's own +2 proficiency. The pact weapon's
    // bonuses are restored as the seat's runtime modifiers (each tested against the attack as it is made).
    assert.equal(card.attack.bonus, 15);
    const mods = (applies: string) => (built.setup.modifiers as Any[])
      .filter(m => m.applies === applies && /Infernal Pact|Iron Armbands/.test(m.source))
      .map(m => [m.source, m.value]).sort();
    assert.deepEqual(mods('attack'), [
      ['Infernal Pact Weapon (Feat)', 2], ['Infernal Pact Weapon (Superior Implement)', 1], ['Infernal Pact Weapon (off-hand enhancement)', 3],
    ]);
    assert.deepEqual(mods('damage'), [
      ['Infernal Pact Reward', 9], ['Infernal Pact Weapon (Feat)', 2], ['Infernal Pact Weapon (off-hand enhancement)', 3], ['Iron Armbands of Power (heroic tier)', 2],
    ]);
    assert.equal(built.setup.weapon?.dieExpr, '1d12');
  } finally { net.restore(); }
});

test('with the Inherent Bonuses option the pact weapon still counts one enhancement bonus (+3, not +3 and +3)', async () => {
  const net = serveMigratedPactWeapons();
  try {
    const payload = { ...hexblade([BLADE, ROD, ARMBANDS]), inherentBonuses: true };
    const store = await restoredStore(payload);
    assert.equal(store.inherentWeaponEnhancement, 3, 'the inherent track is +3 at level 15');
    const { pm, stop } = await powerMath();
    try {
      await eventually(() => pm.weapon.value?.name === 'Blade of Annihilation' && pm.weapon.value?.damageDice ? true : null);
      const wu = pm.workupFor(SOUL_EATER);
      assert.equal(wu.attack?.total, 21, termsOf(wu.attack?.terms ?? []));
      assert.equal(wu.damage?.expression, '1d12+22', termsOf(wu.damage?.terms ?? []));
    } finally { stop(); }

    const { deriveCharacterSnapshot } = await import('../../packages/client/src/utils/deriveCharacterSnapshot.js');
    const { buildHeroSetup } = await import('../../packages/client/src/proving/heroSetup.js');
    const derived: Any = await deriveCharacterSnapshot(payload);
    assert.equal(derived.stamp.inherentEnhancement, 3);
    const seat = { id: 'tok-kardu', characterId: 'c1', ownerUid: 'u1', pos: { x: 1, y: 1, elev: 0 }, controller: 'host' as const };
    const built = buildHeroSetup({ name: 'Kardu', level: 15, className: 'Hexblade', payload: derived.payload }, derived.stamp,
      new Map([[SOUL_EATER.id, { fields: SOUL_EATER_FIELDS }]]) as never, seat,
      { features: [], items: [{ id: BLADE.id, name: BLADE.name, fields: { Damage: '1d12', 'Proficiency Bonus': '2', 'Weapon Category': 'Military Melee' }, enhancement: 0, slot: 'mainHand', hasBuilderRules: false }] });
    const card: Any = built.setup.powers.find((p: Any) => p.name === 'Soul Eater');
    // The off-hand enhancement is restored at the roll (+3); the inherent +3 is not ALSO baked into the base.
    assert.equal(card.attack.bonus, 15);
  } finally { net.restore(); }
});
