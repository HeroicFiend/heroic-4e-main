/**
 * 0.8.318 — the sheet's power math with no weapon in hand, through the REAL store and usePowerMath.
 *
 * An empty hand, or a wand in the main hand (no weapon — the sheet's 0.8.317 reading), attacks unarmed: 1d4 and no
 * proficiency bonus, the Character Builder's "Unarmed" block. A weapon in hand is untouched; a monk's Monk Unarmed
 * Strike keeps its own line; a feat that sets the unarmed die (Bladed Fists: `modify name="Unarmed attack"
 * Field="Damage" value="1d6"`) gives its die, and the builder stamps it for the delve seat and the table.
 *
 * Run: npm run test:store   (record new fixtures: RECORD_HTTP=1)
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { effectScope } from 'vue';

const WIZARD = 'ID_FMP_CLASS_9';
const FIGHTER = 'ID_FMP_CLASS_3';
const MAGIC_WAND = { id: '6650757c-674e-4786-a2db-205a0078ca36', internalId: 'ID_FMP_MAGIC_ITEM_951', name: 'Magic Wand +1', magicItemType: 'Wand', enhancement: 1 };
const LONGSWORD = { id: '49cfd8a8-5267-460a-bc6b-a0fbbe8d1330', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', weaponGroup: 'Heavy Blade', handsRequired: 'One-Handed' };
const MONK_STRIKE = { id: '9cf455fa-5b29-4960-81bc-64262d223332', internalId: 'ID_INTERNAL_WEAPON_MONK_UNARMED_STRIKE', name: 'Monk Unarmed Strike', weaponGroup: 'Unarmed' };
const BLADED_FISTS = 'ID_TIV_FEAT_DRAGON_MAGAZINE_419-8';

const MBA = {
  id: 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK', name: 'Melee Basic Attack', keywords: ['Weapon'], attackType: 'Melee weapon',
  fields: { Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.' },
};

async function freshStore(classId: string) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: any = useBuilderV3Store();
  await store.init();
  await store.setClass(classId);
  store.recompute();
  return store;
}

const tick = () => new Promise(r => setTimeout(r, 50));
async function eventually<T>(fn: () => T, timeoutMs = 5000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - t0 > timeoutMs) return fn();
    await tick();
  }
}

async function powerMath() {
  const { usePowerMath } = await import('../../packages/client/src/composables/usePowerMath.js');
  const scope = effectScope();
  const pm = scope.run(() => usePowerMath())!;
  return { pm, stop: () => scope.stop() };
}

test('an empty hand swings an unarmed attack: 1d4, no proficiency bonus', async () => {
  const store = await freshStore(WIZARD);
  const { pm, stop } = await powerMath();
  try {
    await eventually(() => pm.weapon.value);
    assert.equal(pm.weapon.value?.name, 'Unarmed attack');
    assert.equal(pm.weapon.value?.damageDice, '1d4');
    assert.equal(pm.weapon.value?.unarmed, true);
    const wu = pm.workupFor(MBA);
    assert.ok(wu.damage?.expression.startsWith('1d4'), `the card's damage: ${wu.damage?.expression}`);
    assert.ok(!(wu.attack?.terms ?? []).some((t: any) => t.type === 'proficiency'), 'no proficiency term');
    // The builder stamps nothing for the plain 1d4 (readers default to it).
    assert.equal(store.cachedStatsSnapshot().unarmedDie, undefined);
  } finally { stop(); }
});

test('a wand in the main hand is no weapon: the hand attacks unarmed, and lends it no enhancement', async () => {
  const store = await freshStore(WIZARD);
  store.setSelectedEquipment([{ ...MAGIC_WAND, equippedSlot: 'mainHand' }]);
  store.recompute();
  const { pm, stop } = await powerMath();
  try {
    await eventually(() => pm.weapon.value?.unarmed ? true : null);
    assert.equal(pm.weapon.value?.damageDice, '1d4');
    const wu = pm.workupFor(MBA);
    assert.ok(!(wu.attack?.terms ?? []).some((t: any) => t.type === 'enhancement'), 'the wand\'s +1 is the wand\'s');
  } finally { stop(); }
});

test('a weapon in hand is untouched', async () => {
  const store = await freshStore(FIGHTER);
  store.setSelectedEquipment([{ ...LONGSWORD, equippedSlot: 'mainHand' }]);
  store.recompute();
  const { pm, stop } = await powerMath();
  try {
    await eventually(() => pm.weapon.value?.name === 'Longsword' ? true : null);
    assert.equal(pm.weapon.value?.damageDice, '1d8');
    assert.equal(pm.weapon.value?.unarmed, undefined);
    assert.equal(pm.weapon.value?.proficiencyBonus, 3);
  } finally { stop(); }
});

test('a monk\'s Monk Unarmed Strike keeps its own line; the generic fist is never put in front of it', async () => {
  const store = await freshStore(FIGHTER);
  store.setSelectedEquipment([{ ...MONK_STRIKE, equippedSlot: 'offHand' }]);
  store.recompute();
  const { pm, stop } = await powerMath();
  try {
    await eventually(() => pm.mbaVariants.value.length ? true : null);
    assert.equal(pm.weapon.value, null, 'no generic unarmed attack');
    assert.deepEqual(pm.mbaVariants.value.map((v: any) => [v.name, v.damageDice]), [['Monk Unarmed Strike', '1d8']]);
  } finally { stop(); }
});

test('Bladed Fists sets the unarmed die to 1d6 — on the card and in the stamp the delve reads', async () => {
  const store = await freshStore(FIGHTER);
  const api = await import('../../packages/client/src/api/interpreter.js');
  await api.loadEntryBundle(BLADED_FISTS);
  await store.setSelectedFeats([{ id: 'f0', internalId: BLADED_FISTS, name: 'Bladed Fists' }]);
  store.recompute();
  assert.ok(store.context.modifications.some((m: any) => m.targetName === 'Unarmed attack' && m.field === 'Damage' && m.value === '1d6'),
    'the feat\'s own rule node reached the context');
  const { pm, stop } = await powerMath();
  try {
    await eventually(() => pm.weapon.value?.damageDice === '1d6' ? true : null);
    assert.equal(pm.weapon.value?.damageDice, '1d6');
    // Its +2 proficiency is a statadd bucket the unarmed context's group lets through.
    const wu = pm.workupFor(MBA);
    assert.ok((wu.attack?.terms ?? []).some((t: any) => t.value === 2 && /Bladed Fists/.test(t.label)), JSON.stringify(wu.attack?.terms));
    assert.equal(store.cachedStatsSnapshot().unarmedDie, '1d6');
  } finally { stop(); }
});
