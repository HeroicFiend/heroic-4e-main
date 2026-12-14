/**
 * 0.8.345 — Staff of Defense's +1 AC with the staff in the weapon hand (tracker zseqlZRf0FILnC7bxjMM:
 * "When equipped with this class feature, your wizard is supposed to gain a +1 AC bonus … The AC bonus does not take
 * effect. The workaround … is to select the +1 ac custom bonus to the staff").
 *
 * The feature's rule is `statadd AC +1 wearing="implement:staff"` (ID_FMP_CLASS_FEATURE_770). The reporter's quarterstaff sat in
 * the main hand (the common wizard: nothing in the implement slot), and nothing in the Wizard's data marks a held
 * Staff-group weapon as the staff implement — the class grants the implement PROFICIENCY only — so the wearing check
 * found no staff. A staff is a quarterstaff: a Staff-group weapon in either hand is now the staff implement of a
 * character proficient with it (context.ts resolveWeapliments), and `implement:` checks read both hands.
 *
 * Through the REAL builder store, the retained quarterstaff row as /api/interpreter/equipment-details returns it.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';
import { getStackedStatBreakdown } from '../../packages/shared/src/interpreter/context.js';

type Any = any;
const WIZARD = 'ID_FMP_CLASS_9';
const ELADRIN = 'ID_FMP_RACE_3';
const STAFF_OF_DEFENSE = 'ID_FMP_CLASS_FEATURE_770';
const ABILITIES = { Str: 10, Con: 14, Dex: 12, Int: 18, Wis: 13, Cha: 10 };

/** The retained quarterstaff row, as the equipment picker files it in the main hand. */
const quarterstaff = (equipped: boolean): Any => ({
  id: 'e0342d82-3b5c-4eb3-a947-bc3c6cc39a62', internalId: 'ID_FMP_WEAPON_10', name: 'Quarterstaff',
  weaponGroup: 'Staff', weaponCategory: 'Simple Melee', handsRequired: 'Two-Handed', itemSlot: 'Two-Hands',
  goldCost: 5, acquiredFree: true, isDoubleWeapon: false, rawRules: [], propertyEffects: [],
  ...(equipped ? { equippedSlot: 'mainHand' } : {}),
});

async function wizard(staffEquipped: boolean) {
  setActivePinia(createPinia());
  localStorage.clear();
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  const ok = await store.restoreFromPayload({
    version: 3, level: 1, classInternalId: WIZARD, raceInternalId: ELADRIN,
    baseAbilities: { ...ABILITIES },
    resolvedChoices: {}, trainedSkills: [], selectedFeats: [], selectedPowers: {},
    selectedEquipment: [quarterstaff(staffEquipped)],
  }, `staff of defense ${staffEquipped ? 'held' : 'carried'}`, null);
  assert.equal(ok, true, `restore failed — ${store.error}`);
  for (let i = 0; i < 60 && store.hp <= 0; i++) await new Promise(r => setTimeout(r, 50));
  // Arcane Implement Mastery (ID_FMP_CLASS_FEATURE_444: "Choose one of the following" — Orb, Staff, Tome, Wand) →
  // Staff of Defense.
  const sel = (store.pendingSelections as Any[]).find(s => s.selectionType === 'Class Feature' && s.sourceEntryId === 'ID_FMP_CLASS_FEATURE_444');
  assert.ok(sel, `no Arcane Implement Mastery select: ${(store.pendingSelections as Any[]).map(s => `${s.selectionType}:${s.sourceEntryId}:${s.category ?? ''}`).join(' ; ')}`);
  await store.resolveChoice(`Class Feature:${sel.sourceEntryId}`, STAFF_OF_DEFENSE);
  for (let i = 0; i < 40; i++) await new Promise(r => setTimeout(r, 50));
  store.recompute();
  return store;
}

const acTerms = (store: Any): string[] =>
  getStackedStatBreakdown(store.context, 'AC').active.map((b: Any) => `${b.source}|${b.value}`);

const applied = (store: Any): string[] => (store.context.appliedEntries as Any[]).map(e => e.entryName ?? e.entryId);

test('Staff of Defense: +1 AC with the quarterstaff in the main hand (no implement-slot item)', async () => {
  const store = await wizard(true);
  assert.ok(applied(store).includes('Staff of Defense'), `Staff of Defense evaluated; applied: ${applied(store).join(', ')}`);
  const terms = acTerms(store);
  assert.ok(terms.some(t => /^Staff of Defense\|1$/.test(t)), `AC terms: ${terms.join(', ')}`);
  // The held staff is the staff implement: the wearing set says so.
  assert.equal(store.context.equipment.mainHand?.implementTypes?.includes('staff'), true);
});

test('Staff of Defense: nothing without the staff in hand (carried, not wielded)', async () => {
  const store = await wizard(false);
  assert.ok(applied(store).includes('Staff of Defense'), `Staff of Defense evaluated; applied: ${applied(store).join(', ')}`);
  const terms = acTerms(store);
  assert.ok(!terms.some(t => /^Staff of Defense\|/.test(t)), `AC terms: ${terms.join(', ')}`);
});
