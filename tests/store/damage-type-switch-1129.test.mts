/**
 * 0.8.362 (7FwMjqsL — "No way to activate elemental converters"): the reporter's dagger carries Frost Weapon ("All
 * damage dealt by this weapon is cold damage", an at-will free action) and a Siberys Shard of Merciless Cold ("+1 to
 * damage rolls with cold attacks that use the augmented weapon" — `cold:damage(…)`). Nothing said the dagger was dealing
 * cold, so the shard's bonus never reached a power. Through the real store and power math:
 *  1. switched off: a weapon power keeps its own damage, and the shard adds nothing;
 *  2. switched to cold (store.setDamageTypeSwitch — the Gear step's switch, saved on the row): the power is retyped cold
 *     (the card swaps its keywords with retypeFor), the computed Hit says cold and the shard's +1 is in the damage;
 *  3. the choice is saved with the character and switching back drops the key (never an undefined).
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/damage-type-switch-1129.test.mts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

type Any = any;
const FIGHTER = 'ID_FMP_CLASS_3';
const DAGGER = {
  id: '2d36cdee-d99c-4e20-8562-a5787efcb7e9', internalId: 'ID_FMP_WEAPON_3', name: 'Dagger', equippedSlot: 'mainHand',
  weaponGroup: 'Light Blade', handsRequired: 'One-Handed', weaponCategory: 'Simple Melee',
  enchantment: { id: '3f600593-c53d-493c-8562-b5f90c3a858e', internalId: 'ID_FMP_MAGIC_ITEM_693', name: 'Frost Weapon +1', enhancement: 1 },
  augment: {
    id: '41a9fa08-2a76-4e08-aef0-217454428c09', internalId: 'ID_FMP_MAGIC_ITEM_5329', name: 'Siberys Shard of Merciless Cold (heroic tier)',
    rawRules: [{ tag: 'statadd', attrs: { name: 'cold:damage(Siberys Shard of Merciless Cold (heroic tier))', value: '+1' } }],
  },
};
const STRIKE = {
  id: 'TEST_STRIKE', name: 'Test Strike', keywords: ['Martial', 'Weapon'], attackType: 'Melee weapon', usage: 'At-Will',
  fields: { Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' },
};

const tick = () => new Promise(r => setTimeout(r, 50));

async function setup(): Promise<{ store: Any; pm: Any; stop: () => void }> {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  await store.setClass(FIGHTER);
  store.setSelectedEquipment([structuredClone(DAGGER)]);
  store.recompute();
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm: Any = scope.run(() => usePowerMath());
  for (let i = 0; i < 100 && !pm.weapon.value?.damageDice; i++) await tick();
  return { store, pm, stop: () => scope.stop() };
}

/** What useSheetPowerCards does with retypeFor: swap the damage keywords, then work the power up. */
function cardWorkup(pm: Any) {
  const retype = pm.retypeFor(STRIKE);
  const keywords = retype ? [...STRIKE.keywords, retype.charAt(0).toUpperCase() + retype.slice(1)] : STRIKE.keywords;
  return { retype, wu: pm.workupFor({ ...STRIKE, keywords, damageRetype: retype }) };
}
const shardTerm = (wu: Any) => (wu.damage?.terms ?? []).find((t: Any) => /Siberys/.test(t.label));

test('switched off: the dagger deals its own damage and the cold shard adds nothing', async () => {
  const { pm, stop } = await setup();
  try {
    const { retype, wu } = cardWorkup(pm);
    assert.equal(retype, null);
    assert.ok(wu.damage, 'the power has a damage workup');
    assert.equal(shardTerm(wu), undefined);
  } finally { stop(); }
});

test('switched to cold: the power deals cold and the shard\'s +1 is in its damage; the choice is saved', async () => {
  const { store, pm, stop } = await setup();
  try {
    store.setDamageTypeSwitch(DAGGER.id, { type: 'cold' });
    for (let i = 0; i < 100 && !pm.weapon.value?.damageTypeSwitch; i++) await tick();
    const { retype, wu } = cardWorkup(pm);
    assert.equal(retype, 'cold');
    const term = shardTerm(wu);
    assert.ok(term, `damage terms: ${(wu.damage?.terms ?? []).map((t: Any) => `${t.label}=${t.value}`).join(', ')}`);
    assert.equal(term.value, 1);
    const saved = store.serializePayload().selectedEquipment.find((e: Any) => e.id === DAGGER.id);
    assert.deepEqual(saved.damageTypeSwitch, { type: 'cold' });
    store.setDamageTypeSwitch(DAGGER.id, null);
    const after = store.serializePayload().selectedEquipment.find((e: Any) => e.id === DAGGER.id);
    assert.equal('damageTypeSwitch' in after, false, 'switched back: the key is gone');
  } finally { stop(); }
});
