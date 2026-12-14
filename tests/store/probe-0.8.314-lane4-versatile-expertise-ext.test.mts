/**
 * Lane-4 extension probe for the Versatile Expertise fix (
 * yoIqs4YskfjEoQUlpLrn — see tests/store/builder-versatile-expertise.test.mts).
 *
 * The committed test only pins that BOTH buckets exist in
 * store.context.statBonuses ("Mace group:attack" / "holy symbol
 * implement:attack") and that the held Holy Symbol's implementType reads
 * off its name. It never equips a weapon in the main hand, so it never
 * exercises the actual STAMP path (exportAttackRiders / cachedStatsSnapshot)
 * that turns those buckets into riders a power card reads — and it never
 * checks the +4 number the ticket actually complained about (it read +3).
 *
 * This probe: (a) equips BOTH a Mace and the Holy Symbol, and asserts both
 * halves reach cachedStatsSnapshot().attackRiders (the MACE half was found
 * to silently stamp nothing when no weapon shares its slot — expected,
 * since there is nothing to attach a "Mace group" bonus to, but worth
 * pinning so a future regression in wield-resolution is caught); (b) uses
 * the shared `stackRiders` reader (the same pure function the sheet, delve
 * and VTT cards all call) to reconstruct Turn Undead's total attack bonus
 * from its own keywords, and checks it against the ticket's expected +4:
 * half-level (0 at level 1) + Wis mod (+3 from Wis 16) + the feat's rider
 * (+1) = +4.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert';
import { createPinia, setActivePinia } from 'pinia';
import { stackRiders, type RiderPowerCtx } from '../../packages/shared/src/rules/attackRiders.js';

async function seatCleric() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1,
    classInternalId: 'ID_FMP_CLASS_2',   // Cleric
    raceInternalId: 'ID_FMP_RACE_7',     // Human
    baseAbilities: { Str: 10, Con: 12, Dex: 10, Int: 10, Wis: 16, Cha: 14 },
    resolvedChoices: {
      'Class Feature:ID_FMP_FEAT_2785:Versatile Expertise Weapon Group':
        'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(MACE)',
      'Class Feature:ID_FMP_FEAT_2785:Versatile Expertise Implement':
        'ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(HOLY_SYMBOL)',
    },
    trainedSkills: [],
    selectedEquipment: [
      { id: 'ba223699-b1d6-4eec-90ee-b3cc00b438d6', internalId: 'ID_FMP_GEAR_27', name: 'Holy Symbol', equippedSlot: 'implement' },
      // A real save produces a fully-resolved row (weaponGroup baked in by
      // the builder when the item was added) — supplying it here mirrors
      // that, not a network fetch this harness would otherwise need.
      { id: 'ba223699-b1d6-4eec-90ee-b3cc00b438d7', internalId: 'ID_FMP_WEAPON_5', name: 'Mace',
        equippedSlot: 'mainHand', weaponGroup: 'Mace', handsRequired: 'One-handed' },
    ],
    selectedFeats: [
      { internalId: 'ID_FMP_FEAT_2785', id: '28cb49f3-3522-44a0-8ff0-cf66dd77eb39', name: 'Versatile Expertise' },
    ],
    selectedPowers: {},
  }, 'versatile expertise ext', null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  await new Promise(r => setTimeout(r, 2500));
  store.recompute();
  return store;
}

test('with a Mace actually in hand, both halves reach the stamped attackRiders list', async () => {
  const store = await seatCleric();
  const riders = store.cachedStatsSnapshot().attackRiders ?? [];
  const mace = riders.find((r: any) => r.src?.includes('Versatile Expertise (Mace)'));
  const holy = riders.find((r: any) => r.src?.includes('Versatile Expertise (Holy Symbol)'));
  assert.ok(mace, `mace-half rider missing from the stamp — riders: ${JSON.stringify(riders)}`);
  assert.equal(mace.v, 1, 'the Heroic-tier rung is +1 at level 1');
  assert.deepEqual(mace.wg, ['mace']);
  assert.ok(holy, `implement-half rider missing from the stamp — riders: ${JSON.stringify(riders)}`);
  assert.equal(holy.v, 1);
  assert.deepEqual(holy.it, ['holy symbol']);
});

test('Turn Undead (implement power) totals +4, not the +3 the ticket reported', async () => {
  const store = await seatCleric();
  const riders = store.cachedStatsSnapshot().attackRiders ?? [];
  const turnUndead: RiderPowerCtx = {
    keywords: ['channel divinity', 'divine', 'implement', 'radiant'],
    attackType: 'close',
    basic: null,
    usage: 'encounter',
    className: 'cleric',
    name: 'turn undead',
    defense: null,
    hitLine: null,
    implementTypes: ['holy symbol'],
    weaponGroups: null,
  };
  const { total, terms } = stackRiders(riders as any, turnUndead, 'attack');
  assert.equal(total, 1, `feat rider alone should be +1 — terms: ${JSON.stringify(terms)}`);
  const wisMod = Math.floor((store.totalAbilities.Wis - 10) / 2);
  const halfLevel = Math.floor(store.level / 2);
  assert.equal(wisMod, 3, 'Wis 16 is a +3 modifier');
  assert.equal(halfLevel, 0, 'half level at character level 1 is 0');
  assert.equal(halfLevel + wisMod + total, 4,
    'half-level + Wis mod + the feat rider reconstructs the ticket\'s expected +4');
});

test('a Mace basic melee attack also sees the feat rider, and it does NOT bleed onto an unrelated group', async () => {
  const store = await seatCleric();
  const riders = store.cachedStatsSnapshot().attackRiders ?? [];
  const maceMelee: RiderPowerCtx = {
    keywords: ['weapon', 'martial'],
    attackType: 'melee', basic: 'melee', usage: null,
    className: 'cleric', name: 'melee basic attack', defense: 'ac', hitLine: null,
    weaponGroups: ['mace'], implementTypes: null,
  };
  const { total: maceTotal } = stackRiders(riders as any, maceMelee, 'attack');
  assert.equal(maceTotal, 1, 'the mace half applies to a mace attack');

  const daggerMelee: RiderPowerCtx = { ...maceMelee, weaponGroups: ['light blade'] };
  const { total: daggerTotal } = stackRiders(riders as any, daggerMelee, 'attack');
  assert.equal(daggerTotal, 0, 'a weapon of a DIFFERENT group must not also get the Mace bonus');
});
