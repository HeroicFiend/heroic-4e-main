/**
 * 0.8.366 (Discord Dec 10: "His character was granted proficiency with superior melee when he doesn't have
 * it"). The swordmage's Swordmage Implements grants "Implement Proficiency (Heavy Blade group)" and "(Light Blade
 * group)", and their rules grant one implement proficiency per blade — "Implement Proficiency (Bastard sword)",
 * "(Fullblade)", "(Parrying dagger)". Two weapon readers took those as WEAPON proficiencies:
 *   - utils/weaponProficient.isProficient (attack math on the sheet, power cards, the delve seat) by substring;
 *   - useEquipmentProficiency's group test ("heavy blade" inside "implement proficiency (heavy blade group)").
 * In production 16 of 109 swordmages carry a bastard sword with no feat that gives it (one of them a level
 * 11 warforged swordmage, among them); each got +3 to hit and no "not proficient" mark. The swordmage's printed
 * weapons are simple melee, military light blades and military heavy blades — no superior blade.
 *
 * Real store, real class grants. Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/r366-r-swordmage-superior-blades.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

const SWORDMAGE = 'ID_FMP_CLASS_53';
const WEAPONS = [
  { name: 'Bastard sword', category: 'Superior Melee', group: 'Heavy Blade' },
  { name: 'Fullblade', category: 'Superior Melee', group: 'Heavy Blade' },
  { name: 'Parrying dagger', category: 'Superior Melee', group: 'Light Blade' },
  { name: 'Longsword', category: 'Military Melee', group: 'Heavy Blade' },
  { name: 'Short sword', category: 'Military Melee', group: 'Light Blade' },
  { name: 'Club', category: 'Simple Melee', group: 'Mace' },
];

async function swordmage(extra: string[] = []) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  await store.setClass(SWORDMAGE);
  if (extra.length) store.customProficiencies = [...extra];
  store.recompute();
  return store;
}

async function verdicts(store: { proficiencies: string[] }) {
  const { isProficient } = await import('../../packages/client/src/utils/weaponProficient.js');
  const { useEquipmentProficiency } = await import('../../packages/client/src/composables/useEquipmentProficiency.js');
  const { checkProficiency } = useEquipmentProficiency();
  const out: Record<string, string> = {};
  for (const w of WEAPONS) {
    const atk = isProficient(store.proficiencies, w.name, w.category);
    const eq = checkProficiency({ name: w.name, category: 'weapon', type: 'weapon', weaponCategory: w.category, weaponGroup: w.group } as never);
    out[w.name] = `${atk ? 'attack+' : 'attack-'} ${eq.proficient ? 'equip+' : 'equip-'}`;
  }
  return out;
}

test('a swordmage holds the blades as implements (the shape that leaked)', async () => {
  const store = await swordmage();
  const p = store.proficiencies;
  assert.ok(p.includes('Implement Proficiency (Heavy Blade group)'), p.join(' | '));
  assert.ok(p.includes('Implement Proficiency (Bastard sword)'), p.join(' | '));
});

test('a swordmage is not proficient with the superior blades, and is with its military and simple weapons', async () => {
  const v = await verdicts(await swordmage());
  assert.deepEqual(v, {
    'Bastard sword': 'attack- equip-',
    Fullblade: 'attack- equip-',
    'Parrying dagger': 'attack- equip-',
    Longsword: 'attack+ equip+',
    'Short sword': 'attack+ equip+',
    Club: 'attack+ equip+',
  });
});

test('the feat that gives the bastard sword still does, and only that blade', async () => {
  const v = await verdicts(await swordmage(['Weapon Proficiency (Bastard sword)']));
  assert.equal(v['Bastard sword'], 'attack+ equip+');
  assert.equal(v.Fullblade, 'attack- equip-');
});

test('only weapon proficiencies count as weapon proficiencies; an empty weapon name matches nothing', async () => {
  const { isProficient, isWeaponProficiencyName } = await import('../../packages/client/src/utils/weaponProficient.js');
  assert.equal(isWeaponProficiencyName('Implement Proficiency (Bastard sword)'), false);
  assert.equal(isWeaponProficiencyName('Superior Implement Training (Accurate orb)'), false);
  assert.equal(isWeaponProficiencyName('Armor Proficiency (Leather)'), false);
  assert.equal(isWeaponProficiencyName('Weapon Proficiency (Bastard sword)'), true);
  assert.equal(isWeaponProficiencyName('Military Heavy Blade'), true);
  assert.equal(isProficient(['Weapon Proficiency (Longsword)'], '', ''), false);
  assert.equal(isProficient(['Implement Proficiency (Monk Unarmed Strike)'], 'Monk Unarmed Strike', ''), false);
  assert.equal(isProficient(['Weapon Proficiency (Monk Unarmed Strike)'], 'Monk Unarmed Strike', ''), true);
});
