/**
 * 0.8.349 (B-HYB — RFacxYZDQIPg6sgB6tak, q3x1XcOywpW4uTX0gTuE): the Essentials subclass hybrids'
 * own power picks (Dragon 400). Prerequisite strings below are the production rows' (heroic4e.com/api/entries,
 * checked 2026-11-03): Dread Smite e870e186 "Blackguard or Hybrid Blackguard"; Assassin's Strike (Hybrid) 7a5afa28
 * and Hybrid Poison Use 5 3fb9acdd "Hybrid Executioner"; Arcing Smite 6ab2644a (a paladin encounter power)
 * "!Hybrid Blackguard, !Hybrid Cavalier".
 *
 * Run: node --import tsx --test tests/unit/hybrid-subclass-picks-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility, isHybridSubclassPickPrereq } from '../../packages/server/src/services/builder.ts';
import {
  isSecondUseWithoutFirst, passesExactSlotLevel, secondUseBaseName,
} from '../../packages/client/src/utils/hybridSubclassPicks.ts';

const DREAD = 'Blackguard or Hybrid Blackguard';
const EXEC = 'Hybrid Executioner';
const PALADIN_ENC = '!Hybrid Blackguard, !Hybrid Cavalier';

// The ctx the builder sends (useEligibilityParams.buildCharacterCtxParams): a hybrid's className is 'Hybrid', its
// halves ride hybridClassNames, and each Essentials half's CountsAsClass grants ride countsAsClasses.
const BG_WARLORD = { level: 3, className: 'Hybrid', raceName: 'Vryloka', hybridClassNames: ['Blackguard', 'Warlord'],
  hybridClassIds: ['ID_CDJ_HYBRID_CLASS_40003', 'ID_FMP_HYBRID_CLASS_359'], countsAsClasses: ['Blackguard', 'Paladin'] } as any;
const BG_EXEC = { level: 5, className: 'Hybrid', raceName: 'Human', hybridClassNames: ['Blackguard', 'Executioner'],
  hybridClassIds: ['ID_CDJ_HYBRID_CLASS_40003', 'ID_CDJ_HYBRID_CLASS_40001'],
  countsAsClasses: ['Blackguard', 'Paladin', 'Assassin', 'Executioner'] } as any;
const PAL_WARLORD = { level: 3, className: 'Hybrid', raceName: 'Human', hybridClassNames: ['Paladin', 'Warlord'],
  hybridClassIds: ['ID_FMP_HYBRID_CLASS_354', 'ID_FMP_HYBRID_CLASS_359'], countsAsClasses: [] } as any;
const PALADIN = { level: 3, className: 'Paladin', raceName: 'Human' } as any;
const EXECUTIONER = { level: 3, className: 'Executioner', raceName: 'Human', countsAsClasses: ['Assassin'] } as any;

const verdict = (prereqs: string, ctx: any) => checkFeatEligibility(prereqs, null, ctx.level, ctx);
const full = (r: { eligible: boolean; confidence: string }) => `${r.eligible}/${r.confidence}`;

test('Dread Smite opens, at full confidence, for a hybrid blackguard (both reporters’ builds)', () => {
  assert.equal(full(verdict(DREAD, BG_WARLORD)), 'true/full');
  assert.equal(full(verdict(DREAD, BG_EXEC)), 'true/full');
});

test('Assassin’s Strike (Hybrid) and the Hybrid Poison Use rows open for a hybrid executioner only', () => {
  assert.equal(full(verdict(EXEC, BG_EXEC)), 'true/full');
  assert.equal(full(verdict(EXEC, BG_WARLORD)), 'false/full');
  assert.equal(full(verdict(EXEC, PAL_WARLORD)), 'false/full');
  // A plain Executioner is GRANTED its Assassin's Strike; the hybrid row is not its pick (was "unchecked").
  assert.equal(full(verdict(EXEC, EXECUTIONER)), 'false/full');
});

test('a hybrid that is not a blackguard, and a plain paladin, are refused Dread Smite at full confidence', () => {
  assert.equal(full(verdict(DREAD, PAL_WARLORD)), 'false/full');
  // Before: "Unchecked: Blackguard or Hybrid Blackguard" (shown) for any non-hybrid class.
  assert.equal(full(verdict(DREAD, PALADIN)), 'false/full');
  assert.equal(full(verdict('Hybrid Blackguard', PALADIN)), 'false/full');
});

test('the parent class’s own encounter powers stay closed to a hybrid blackguard, open to a hybrid paladin', () => {
  assert.equal(full(verdict(PALADIN_ENC, BG_WARLORD)), 'false/full');
  assert.equal(full(verdict(PALADIN_ENC, PAL_WARLORD)), 'true/full');
});

test('no class in the context: a "Hybrid <class>" atom is left unchecked, never refused', () => {
  const r = checkFeatEligibility(EXEC, null, 3, { level: 3 } as any);
  assert.equal(r.eligible, true);
  assert.equal(r.confidence, 'partial');
});

test('which rows are a subclass hybrid’s own picks (the powers endpoint admits and flags these)', () => {
  assert.equal(isHybridSubclassPickPrereq(DREAD), true);
  assert.equal(isHybridSubclassPickPrereq(EXEC), true);
  assert.equal(isHybridSubclassPickPrereq('Sentinel or Hybrid Sentinel'), true);
  assert.equal(isHybridSubclassPickPrereq('Cavalier or Hybrid Cavalier'), true);
  assert.equal(isHybridSubclassPickPrereq(PALADIN_ENC), false, 'the exclusion form is not a pick');
  assert.equal(isHybridSubclassPickPrereq('Hybrid character'), true, 'shape only — eligibility decides');
  assert.equal(isHybridSubclassPickPrereq(null), false);
  assert.equal(isHybridSubclassPickPrereq('Blackguard'), false);
});

test('the slot list: a level-1 Dread Smite shows in a level-3 or level-7 encounter slot; dailies keep their level', () => {
  const dread = { name: 'Dread Smite', level: 1, powerUsage: 'Encounter', hybridSubclassPick: true };
  const strike = { name: "Assassin's Strike (Hybrid)", level: 1, powerUsage: 'Encounter', hybridSubclassPick: true };
  const second = { name: 'Dread Smite (Second Use)', level: 7, powerUsage: 'Encounter', hybridSubclassPick: true };
  const poison5 = { name: 'Hybrid Poison Use 5', level: 5, powerUsage: 'Daily', hybridSubclassPick: true };
  const arcing = { name: 'Arcing Smite', level: 3, powerUsage: 'Encounter' };
  const piercing = { name: 'Piercing Smite', level: 1, powerUsage: 'Encounter' };
  assert.equal(passesExactSlotLevel(dread, 3), true);
  assert.equal(passesExactSlotLevel(dread, 7), true);
  assert.equal(passesExactSlotLevel(strike, 3), true);
  // 0.8.351 (B-HYB2): the second use is Dread Smite selected again — any encounter slot (tests/unit/b-hyb2-1105-second-use.test.ts).
  assert.equal(passesExactSlotLevel(second, 3), true, 'the second use is not held to the level the compendium filed it at');
  assert.equal(passesExactSlotLevel(second, 7), true);
  assert.equal(passesExactSlotLevel(poison5, 5), true);
  assert.equal(passesExactSlotLevel(poison5, 9), false, 'the level-9 row is that slot’s');
  assert.equal(passesExactSlotLevel(arcing, 3), true);
  assert.equal(passesExactSlotLevel(piercing, 3), false, 'an ordinary lower-level power still waits for the toggle');
});

test('"(Second Use)" rows are offered once the first is held', () => {
  assert.equal(secondUseBaseName('Dread Smite (Second Use)'), 'Dread Smite');
  assert.equal(secondUseBaseName('Dread Smite'), null);
  assert.equal(isSecondUseWithoutFirst('Dread Smite (Second Use)', ['Powerful Warning']), true);
  assert.equal(isSecondUseWithoutFirst('Dread Smite (Second Use)', ['Powerful Warning', 'Dread Smite']), false);
  assert.equal(isSecondUseWithoutFirst('Holy Smite (Second Use)', ['holy smite']), false);
  assert.equal(isSecondUseWithoutFirst('Arcing Smite', []), false);
});
