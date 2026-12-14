/**
 * 0.8.349 lane B-RULES — gear you are not proficient with, through the REAL builder store (the sheet; the save stamp
 * the campaign table reads; the delve seat derives its stamp through this same recompute).
 *
 *   yQP5aMeGCUlLZYIxcv60  non-proficient armor: -2 attack rolls and -2 Reflex (Rules Compendium p.265)
 *            a shield you are not proficient with gives no shield bonus (Rules Compendium p.267)
 *   sx2mVPasTnAAb8w5TZKJ  Defensive: +1 AC only when proficient with the defensive weapon (AV p.8)
 *
 * Rows are the retained compendium rows (ids, fields, rule nodes copied from prod 2026-11-03). Rows carry their own
 * rawRules so the store's refresh never fires.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/b-rules-proficiency-1103.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { getStackedStatBreakdown } from '../../packages/shared/src/interpreter/context.js';
import { exportAttackRiders } from '../../packages/shared/src/rules/attackRiders.js';

type Any = any;
const WIZARD = 'ID_FMP_CLASS_9';
const FIGHTER = 'ID_FMP_CLASS_3';

// item-sets is best-effort in the store and unrelated to these numbers (see builder-masterwork-armour).
const realWarn = console.warn;
console.warn = (...args: unknown[]) => {
  const line = args.map(String).join(' ');
  if (line.includes('Failed to fetch item sets')) return;
  realWarn(...args);
};

const statadd = (attrs: Record<string, string>) => ({ tag: 'statadd', attrs, children: [] });
const inert = [{ tag: 'textstring', attrs: { name: '_b_rules_test', value: 'x' }, children: [] }];

const CHAIN = {
  id: '9e47a6e0-07d2-487f-88f2-14b8d919030f', internalId: 'ID_FMP_ARMOR_4', name: 'Chainmail',
  armorType: 'Heavy', armorCategory: 'Chain', armorBonus: 6, checkPenalty: -1, speedPenalty: -1,
  rawRules: [
    statadd({ name: 'Armor Class', type: 'Armor', value: '6' }),
    statadd({ name: 'Armor Penalty', type: 'Chain', value: '-1' }),
    statadd({ name: 'Speed', type: 'Armor', value: '-1' }),
    statadd({ name: 'attack rolls', value: '-2', requires: '!Armor Proficiency (Chainmail)' }),
    statadd({ name: 'Reflex Defense', value: '-2', requires: '!Armor Proficiency (Chainmail)' }),
    statadd({ name: 'Armor Class', type: 'Misc', value: '-6', requires: 'Companion Class' }),
  ],
};
const LIGHT_SHIELD = {
  id: '3e2dcdc2-13f1-4cc8-b9af-e209cd7d2a74', internalId: 'ID_FMP_ARMOR_7', name: 'Light Shield',
  armorType: 'Shield', armorCategory: 'Light Shields', shieldBonus: 1,
  rawRules: [
    statadd({ name: 'Light Shield Defense Bonus', value: '+1' }),
    statadd({ name: 'Armor Class', type: 'Shield', value: '+Light Shield Defense Bonus', requires: 'Shield Proficiency (Light)' }),
    statadd({ name: 'Reflex Defense', type: 'Shield', value: '+Light Shield Defense Bonus', requires: 'Shield Proficiency (Light)' }),
    statadd({ name: 'Shield Bonus', type: 'Shield Contribution', value: '1' }),
  ],
};
const LONGSWORD = {
  id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword',
  weaponGroup: 'Heavy Blade', weaponCategory: 'Military Melee', weaponProperties: 'Versatile', handsRequired: 'One-Handed',
  rawRules: inert,
};
const PARRYING_DAGGER = {
  id: '1d9bb702-f2d0-44d2-99b9-d657f2bd8682', internalId: 'ID_FMP_WEAPON_57', name: 'Parrying dagger',
  weaponGroup: 'Light Blade', weaponCategory: 'Superior Melee', weaponProperties: 'Off-hand, Defensive', handsRequired: 'One-Handed',
  rawRules: [{ tag: 'grant', attrs: { name: 'WearingOffHandLightBlade', type: 'Category' }, children: [] }],
};

async function seat(classId: string, rows: Any[], customProficiencies?: string[]) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 5, classInternalId: classId,
    baseAbilities: { Str: 16, Con: 14, Dex: 10, Int: 10, Wis: 12, Cha: 10 },
    resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {},
    selectedEquipment: rows,
    ...(customProficiencies ? { customProficiencies } : {}),
  }, 'b-rules proficiency', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 40 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

const terms = (store: Any, stat: string) =>
  getStackedStatBreakdown(store.context, stat).active.map((b: Any) => `${b.source}|${b.value}`);
const allAttack = (store: Any) => (store.context.statBonuses.get(':attack') ?? []).map((b: Any) => `${b.source}|${b.value}`);

test('armor: a wizard in chainmail takes -2 Reflex and -2 to every attack roll; the armor keeps its +6 AC', async () => {
  const wiz = await seat(WIZARD, [{ ...CHAIN, equippedSlot: 'armor' }]);
  const cloth = await seat(WIZARD, []);
  assert.equal(wiz.defenses.reflex, cloth.defenses.reflex - 2, 'Reflex -2');
  assert.ok(terms(wiz, 'Reflex Defense').includes('Chainmail (not proficient)|-2'));
  // one -2 only: the row's own requires-gated Reflex node is no longer counted beside the rule
  assert.equal(terms(wiz, 'Reflex Defense').filter(t => t.endsWith('|-2')).length, 1);
  assert.deepEqual(allAttack(wiz), ['Chainmail (not proficient)|-2']);
  assert.ok(terms(wiz, 'AC').includes('Chainmail|6'), 'the armor bonus still counts');
});

test('armor: a fighter (proficient with chainmail) takes nothing', async () => {
  const f = await seat(FIGHTER, [{ ...CHAIN, equippedSlot: 'armor' }]);
  assert.ok(!terms(f, 'Reflex Defense').some(t => t.includes('not proficient')));
  assert.deepEqual(allAttack(f), []);
});

test('armor: a proficiency added by hand on the builder counts', async () => {
  const wiz = await seat(WIZARD, [{ ...CHAIN, equippedSlot: 'armor' }], ['Armor Proficiency (Chainmail)']);
  assert.deepEqual(allAttack(wiz), []);
});

test('armor: the -2 reaches the save stamp attack riders (campaign-table cards, delve seat)', async () => {
  const wiz = await seat(WIZARD, [{ ...CHAIN, equippedSlot: 'armor' }]);
  const riders = exportAttackRiders(wiz.context.statBonuses, null, null);
  const r = riders.find((x: Any) => x.src === 'Chainmail (not proficient)');
  assert.ok(r, `riders: ${JSON.stringify(riders)}`);
  assert.equal(r!.t, 'attack');
  assert.equal(r!.v, -2);
  assert.equal(r!.tags, undefined, 'unscoped: every attack');
});

test('shield: a wizard with a light shield gets no shield bonus (no proficiency: no benefit, no penalty)', async () => {
  const wiz = await seat(WIZARD, [{ ...LIGHT_SHIELD, equippedSlot: 'shield' }]);
  const bare = await seat(WIZARD, []);
  assert.equal(wiz.defenses.ac, bare.defenses.ac);
  assert.equal(wiz.defenses.reflex, bare.defenses.reflex);
  assert.deepEqual(allAttack(wiz), []);
});

test('shield: a fighter with a light shield gets +1 AC and Reflex', async () => {
  const f = await seat(FIGHTER, [{ ...LIGHT_SHIELD, equippedSlot: 'shield' }]);
  const bare = await seat(FIGHTER, []);
  assert.equal(f.defenses.ac, bare.defenses.ac + 1);
  assert.equal(f.defenses.reflex, bare.defenses.reflex + 1);
});

test('defensive: a fighter with a longsword and a parrying dagger (superior, not proficient) gets no +1 AC', async () => {
  const f = await seat(FIGHTER, [{ ...LONGSWORD, equippedSlot: 'mainHand' }, { ...PARRYING_DAGGER, equippedSlot: 'offHand' }]);
  assert.ok(!terms(f, 'AC').some(t => t.includes('(defensive)')), terms(f, 'AC').join(' '));
});

test('defensive: with Weapon Proficiency (Parrying dagger) the +1 AC is back', async () => {
  const f = await seat(FIGHTER, [{ ...LONGSWORD, equippedSlot: 'mainHand' }, { ...PARRYING_DAGGER, equippedSlot: 'offHand' }],
    ['Weapon Proficiency (Parrying dagger)']);
  assert.ok(terms(f, 'AC').includes('Parrying dagger (defensive)|1'), terms(f, 'AC').join(' '));
});
