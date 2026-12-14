/**
 * 8eih2tH0 — "While building a vampire and taking Battle Awareness and Novice Power I am unable to swap an
 * encounter attack for a fighter encounter attack."
 *
 * The vampire (ID_FMP_CLASS_817) has no encounter or daily power slots: its attacks come from levelled class features
 * (Feral Assault: grant ID_FMP_POWER_13857 Level="3-16", printed "Vampire Attack 3", Encounter, Attack). The same shape
 * is in the data for the warpriest's domain powers ("Cleric Attack 1"), the hexblade's pact powers ("Warlock Attack 1")
 * and the witch's coven powers ("Wizard Attack 1") — a census of class features granting "<class> Attack N" powers.
 * Novice Power (ID_FMP_FEAT_339) carries `replace name="encounter swap" multiclass="Encounter"` rows.
 *
 * Run: node --import tsx --test tests/unit/granted-power-swap-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  grantedSwapCandidates, judgeGrantedSwaps, readGrantedPowerSwaps, serializeGrantedPowerSwaps, grantedSwapSelections,
  grantedSwapHeldEntries, swapSelectionKey, isSwapSelectionKey, readPowerLine, setAsideNote, swapExemptSlot,
  isMulticlassPickSlot, type GrantedPowerSwap,
} from '../../packages/client/src/utils/grantedPowerSwap.ts';
import { swapQuotaByUsage, multiclassPicksByUsage, swapOfferOpen } from '../../packages/client/src/utils/multiclassSwapQuota.ts';
import { isUnearnedSlotKey } from '../../packages/client/src/utils/normalizeBuild.ts';

// Prod entry-details rows (2026-11-29, heroic4e.com /api/search "Feral Assault": displayText "Vampire Attack 3").
const VAMPIRE_GRANTS = [
  { internalId: 'ID_FMP_POWER_13857', name: 'Feral Assault', fields: { Display: 'Vampire Attack 3', 'Power Usage': 'Encounter', 'Power Type': 'Attack' } },
  { internalId: 'ID_FMP_POWER_13858', name: 'Strength of Blood', fields: { Display: 'Vampire Utility 4', 'Power Usage': 'Encounter', 'Power Type': 'Utility' } },
  { internalId: 'ID_FMP_POWER_13862', name: 'Gaseous Form', fields: { Display: 'Vampire Utility 10', 'Power Usage': 'Daily', 'Power Type': 'Utility' } },
  { internalId: 'ID_FMP_POWER_SWARM', name: 'Swarm of Shadows', fields: { Display: 'Vampire Attack 1', 'Power Usage': 'Daily', 'Power Type': 'Attack' } },
  { internalId: 'ID_FMP_POWER_UNF', name: 'Unfettered Hunger', fields: { Display: 'Vampire Attack 5', 'Power Usage': 'Daily', 'Power Type': 'Attack' } },
  // A feature power (Wild Shape is "Druid Feature"; Power Strike "Fighter Feature") is not a class attack power.
  { internalId: 'ID_FMP_POWER_PS', name: 'Power Strike', fields: { Display: 'Fighter Feature', 'Power Usage': 'Encounter', 'Power Type': 'Attack' } },
  // A paragon path's or theme's attack names no class of the character.
  { internalId: 'ID_FMP_POWER_PP', name: 'Shocking Twister', fields: { Display: 'Shock Trooper Attack 11', 'Power Usage': 'Encounter', 'Power Type': 'Attack' } },
];

const rainOfBlows = (over: Partial<GrantedPowerSwap> = {}): GrantedPowerSwap => ({
  usage: 'Encounter', replacedId: 'ID_FMP_POWER_13857', replacedName: 'Feral Assault', replacedLevel: 3,
  powerId: 'ID_FMP_POWER_RAIN', powerEntryId: 'uuid-rain', powerName: 'Rain of Blows', powerClass: 'Fighter', powerLevel: 3, ...over,
});
const NOVICE = [{ multiclass: 'Encounter', sourceEntryId: 'ID_FMP_FEAT_339' }, { multiclass: 'Encounter', sourceEntryId: 'ID_FMP_FEAT_339' }];

test('the printed line names the class, the kind and the level', () => {
  assert.deepEqual(readPowerLine('Vampire Attack 3'), { className: 'Vampire', kind: 'attack', level: 3 });
  assert.deepEqual(readPowerLine('Widow of Arach-Tinilith Utility 10'), { className: 'Widow of Arach-Tinilith', kind: 'utility', level: 10 });
  assert.equal(readPowerLine('Fighter Feature'), null);
});

test('a vampire with Novice Power is offered its granted encounter attack, not feature powers or path attacks', () => {
  const enc = grantedSwapCandidates(VAMPIRE_GRANTS, 'Encounter', ['Vampire'], 'Fighter');
  assert.deepEqual(enc.map(c => [c.name, c.level]), [['Feral Assault', 3]]);
  const daily = grantedSwapCandidates(VAMPIRE_GRANTS, 'Daily', ['Vampire'], 'Fighter');
  assert.deepEqual(daily.map(c => c.name), ['Swarm of Shadows', 'Unfettered Hunger']);
  const util = grantedSwapCandidates(VAMPIRE_GRANTS, 'Utility', ['Vampire'], 'Fighter');
  assert.deepEqual(util.map(c => c.name), ['Strength of Blood', 'Gaseous Form']);
  // A warpriest's domain power is printed under its parent class (store.powerQueryClassName "Cleric").
  const warpriest = [{ internalId: 'ID_X', name: 'Thundering Steel', fields: { Display: 'Cleric Attack 1', 'Power Usage': 'Encounter', 'Power Type': 'Attack' } }];
  assert.equal(grantedSwapCandidates(warpriest, 'Encounter', ['Warpriest', 'Cleric'], 'Wizard').length, 1);
  // A power of the multiclass class itself is never traded for its own class.
  assert.equal(grantedSwapCandidates(warpriest, 'Encounter', ['Cleric'], 'Cleric').length, 0);
});

test('a swap counts while the feat is held and the replaced power is the character\'s; otherwise the grant is back', () => {
  const held = new Set(['ID_FMP_POWER_13857']);
  const quota = swapQuotaByUsage(NOVICE);
  const ok = judgeGrantedSwaps([rainOfBlows()], { quota, slotPicks: new Map(), heldIds: held });
  assert.equal(ok.applied.length, 1);
  // Retrained / removed Novice Power: no encounter swap left.
  const noFeat = judgeGrantedSwaps([rainOfBlows()], { quota: new Map(), slotPicks: new Map(), heldIds: held });
  assert.deepEqual(noFeat.setAside.map(s => s.reason), ['no-feat']);
  assert.match(setAsideNote(noFeat.setAside[0], 12), /Feral Assault is back/);
  // Level 17: Unleashed Fury replaces Feral Assault (grant Level="3-16") — the swap is set aside, nothing is lost.
  const gone = judgeGrantedSwaps([rainOfBlows()], { quota, slotPicks: new Map(), heldIds: new Set() });
  assert.deepEqual(gone.setAside.map(s => s.reason), ['not-held']);
  // The new power must be of the replaced power's level or lower.
  const high = judgeGrantedSwaps([rainOfBlows({ powerLevel: 7 })], { quota, slotPicks: new Map(), heldIds: held });
  assert.deepEqual(high.setAside.map(s => s.reason), ['too-high']);
});

test('one trade per feat: a slot holding the multiclass power and a granted swap cannot both use Novice Power', () => {
  const held = new Set(['ID_FMP_POWER_13857']);
  const quota = swapQuotaByUsage(NOVICE);
  const spent = judgeGrantedSwaps([rainOfBlows()], { quota, slotPicks: new Map([['encounter', 1]]), heldIds: held });
  assert.deepEqual(spent.setAside.map(s => s.reason), ['swap-used']);
  // And the other way: an applied granted swap closes the slots' multiclass list (B1's quota reads it as a held pick).
  const picks = multiclassPicksByUsage({ 'Encounter:0': { name: 'Cleave', className: 'Fighter' }, ...grantedSwapHeldEntries([rainOfBlows()]) },
    ['Fighter'], new Set(['Encounter:0']));
  assert.equal(picks.get('encounter')?.length, 1);
  assert.equal(swapOfferOpen('Encounter', 'Encounter:1', quota, picks), false);
});

test('the swapped-in power is a pick under its usage with no slot index; the saved field round-trips without undefined', () => {
  const sel = grantedSwapSelections([rainOfBlows()]);
  const key = swapSelectionKey(rainOfBlows());
  assert.equal(key, 'Encounter:swap-ID_FMP_POWER_13857');
  assert.deepEqual(sel[key], { id: 'uuid-rain', internalId: 'ID_FMP_POWER_RAIN', name: 'Rain of Blows', className: 'Fighter' });
  assert.equal(isSwapSelectionKey(key), true);
  assert.equal(isSwapSelectionKey('Encounter:0'), false);
  assert.equal(key.split(':')[0], 'Encounter');
  // Never judged an unearned slot by the seat's reader.
  assert.equal(isUnearnedSlotKey(key, { Encounter: 0 }), false);
  const saved = JSON.parse(JSON.stringify(serializeGrantedPowerSwaps([rainOfBlows()])));
  assert.deepEqual(readGrantedPowerSwaps(saved), [rainOfBlows()]);
  assert.ok(!JSON.stringify(serializeGrantedPowerSwaps([rainOfBlows()])).includes('undefined'));
  // A character saved without the field loads as before; junk is dropped; one record per replaced power.
  assert.deepEqual(readGrantedPowerSwaps(undefined), []);
  assert.deepEqual(readGrantedPowerSwaps(null), []);
  assert.deepEqual(readGrantedPowerSwaps([{ usage: 'Sometimes', replacedId: 'x', powerId: 'y', replacedLevel: 1, powerLevel: 1 }, 7, null]), []);
  assert.equal(readGrantedPowerSwaps([rainOfBlows({ powerName: 'Old' }), rainOfBlows()]).length, 1);
  assert.equal(readGrantedPowerSwaps([rainOfBlows({ powerName: 'Old' }), rainOfBlows()])[0].powerName, 'Rain of Blows');
});

test('slots exempt from the swap quota: a feature\'s cross-class pick and a Paragon Multiclassing pick', () => {
  assert.equal(swapExemptSlot({ classIdFilter: 'ID_FMP_CLASS_126' }), true);
  assert.equal(swapExemptSlot({ multiclassPick: true }), true);
  assert.equal(isMulticlassPickSlot({ multiclassPick: true }), true);
  assert.equal(swapExemptSlot({ usage: 'Encounter' }), false);
});

test('the builder store wires the record through every reader of the character\'s powers', () => {
  const store = fs.readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
  // The replaced power leaves grantedIds (sheet, summary, stamp, export read it); the interpreter's own set keeps it.
  assert.match(store, /const grantedIds = computed\(\(\) => \{\s*const raw = context\.value\.grantedIds;[\s\S]{0,200}out\.delete\(r\.replacedId\)/);
  // The swapped-in power is one of the picks (sheet, builder summary, share card, .dnd4e export).
  assert.match(store, /Object\.assign\(out, grantedSwapSelections\(appliedGrantedPowerSwaps\.value\)\)/);
  // The save's stamp carries it for the table and the delve seat (both read grantedPowers beside selectedPowers).
  assert.match(store, /for \(const r of appliedGrantedPowerSwaps\.value\) \{\s*if \(!grantedPowers\.some\(g => g\.id === r\.powerId\)\) grantedPowers\.push/);
  // Saved only when set, read back tolerant of its absence, cleared on reset.
  assert.match(store, /\.\.\.\(grantedPowerSwaps\.value\.length \? \{ grantedPowerSwaps: serializeGrantedPowerSwaps\(grantedPowerSwaps\.value\) \} : \{\}\)/);
  assert.match(store, /grantedPowerSwaps\.value = readGrantedPowerSwaps\(payload\.grantedPowerSwaps\);/);
  assert.match(store, /grantedPowerSwaps\.value = \[\];/);
  const retrain = fs.readFileSync('packages/client/src/components/builder/RetrainModal.vue', 'utf8');
  assert.match(retrain, /filter\(\(\[slotKey\]\) => !isSwapSelectionKey\(slotKey\)\)/);
  const step = fs.readFileSync('packages/client/src/components/builder/steps/PowersStep.vue', 'utf8');
  assert.match(step, /<GrantedPowerSwaps v-if="!pickingSlot"/);
  assert.match(step, /grantedSwapHeldEntries\(store\.appliedGrantedPowerSwaps \?\? \[\]\)/);
});
