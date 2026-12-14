/**
 * 0.8.362 (C1KXpVa5 — "It [the Rubicant Blade] is even selected as the weapon for the shuriken power, even though
 * it is not a shuriken"): through the real store and the builder's power math (usePowerMath), the reporter's rows — a Rapier with
 * Rubicant Blade +2 in the main hand and an imported Shuriken + Magic Weapon +1 carried (no group, no category: only the
 * id and the name):
 *  1. Poisonous Shuriken ("You must use this power with shuriken") is worked out with the carried shuriken — its 1d4,
 *     its +3 proficiency and its +1 — not the blade's;
 *  2. a power that requires a light blade keeps the rapier in hand (null: worked out as before);
 *  3. with no shuriken carried the card is told none is (and computes nothing with the blade).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/required-weapon-1129.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const ROGUE = 'ID_FMP_CLASS_7';
const RAPIER = {
  id: '167385d3-3a70-45ea-b263-8762225bc9f5', internalId: 'ID_FMP_WEAPON_29', name: 'Rapier', equippedSlot: 'mainHand',
  weaponGroup: 'Light Blade', handsRequired: 'One-Handed', weaponCategory: 'Military Melee',
  enchantment: { id: '51ad3c03-06f0-4f10-9567-fc3c2172927c', internalId: 'ID_FMP_MAGIC_ITEM_9003', name: 'Rubicant Blade +2', enhancement: 2 },
};
const SHURIKEN = {
  id: '5581a31a-eab4-4977-b8b2-2ee912fcdf14', internalId: 'ID_FMP_WEAPON_41', name: 'Shuriken',
  enchantment: { id: 'd1348046-f211-4480-8002-c0f205517283', internalId: 'ID_FMP_MAGIC_ITEM_730', name: 'Magic Weapon +1', enhancement: 1 },
};
const POISONOUS_SHURIKEN = {
  id: 'ID_FMP_POWER_15912', name: 'Poisonous Shuriken', keywords: ['Martial', 'Weapon'], attackType: 'Ranged weapon', usage: 'At-Will',
  fields: { Attack: 'Dexterity vs. AC', Hit: '1[W] damage.', Requirement: 'You must use this power with shuriken.' },
};
const BLADE_POWER = {
  id: 'TEST_BLADE', name: 'Blade Power', keywords: ['Martial', 'Weapon'], attackType: 'Melee weapon', usage: 'At-Will',
  fields: { Attack: 'Dexterity vs. AC', Hit: '1[W] + Dexterity modifier damage.', Requirement: 'You must be wielding a light blade.' },
};

const tick = () => new Promise(r => setTimeout(r, 50));

async function setup(equipment: unknown[]): Promise<{ pm: Any; stop: () => void }> {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass(ROGUE);
  store.setSelectedEquipment(structuredClone(equipment));
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  for (let i = 0; i < 100 && !pm.weapon.value?.damageDice; i++) await tick();
  return { pm, stop: () => scope.stop() };
}
const req = (p: Any) => ({ keywords: p.keywords, attackType: p.attackType, requirement: p.fields.Requirement });

test('Poisonous Shuriken is worked out with the carried shuriken, not the Rubicant Blade', async () => {
  const { pm, stop } = await setup([RAPIER, SHURIKEN]);
  try {
    for (let i = 0; i < 100 && !pm.carriedWeapons.value.length; i++) await tick();
    const pick = pm.requiredWeaponFor(req(POISONOUS_SHURIKEN));
    assert.ok(pick && 'ctx' in pick, JSON.stringify(pick));
    assert.equal(pick.carried, true);
    assert.equal(pick.ctx.baseName, 'Shuriken');
    assert.equal(pick.ctx.damageDice, '1d4');
    assert.equal(pick.ctx.proficiencyBonus, 3);
    assert.equal(pick.ctx.enhancement, 1);
    const withShuriken = pm.workupFor(POISONOUS_SHURIKEN, pick.ctx);
    const withBlade = pm.workupFor(POISONOUS_SHURIKEN);
    assert.ok(withShuriken.attack && withBlade.attack);
    assert.equal(withShuriken.attack.total - withBlade.attack.total, -1, 'the shuriken\'s +1 in place of the blade\'s +2 (both +3 proficient)');
    assert.match(withShuriken.damage?.expression ?? '', /^1d4\b/, withShuriken.damage?.expression);
    assert.match(withBlade.damage?.expression ?? '', /^1d8\b/);
  } finally { stop(); }
});

test('a power that requires a light blade keeps the rapier in hand', async () => {
  const { pm, stop } = await setup([RAPIER, SHURIKEN]);
  try {
    for (let i = 0; i < 100 && !pm.carriedWeapons.value.length; i++) await tick();
    assert.equal(pm.requiredWeaponFor(req(BLADE_POWER)), null);
  } finally { stop(); }
});

test('no shuriken carried: the card is told none is', async () => {
  const { pm, stop } = await setup([RAPIER]);
  try {
    await tick();
    const pick = pm.requiredWeaponFor(req(POISONOUS_SHURIKEN));
    assert.ok(pick && 'none' in pick, JSON.stringify(pick));
    assert.match(pick.none, /^Requires shuriken — none carried/);
  } finally { stop(); }
});
